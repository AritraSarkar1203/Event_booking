import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '../../common/errors.js';
import { env } from '../../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import { AuthRepository, type SafeUser } from './auth.repository.js';
import type { LoginInput, RegisterInput } from './auth.schema.js';
import {
  generateOpaqueRefreshToken,
  hashPassword,
  hashRefreshToken,
  parseDurationToMs,
  signAccessToken,
  type TokenPair,
  verifyPassword,
} from './auth.tokens.js';

export interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuthResponse {
  user: SafeUser;
  tokens: TokenPair;
}

export class AuthService {
  constructor(
    private readonly authRepo = new AuthRepository(),
    private readonly auditService = new AuditService(),
  ) {}

  private async issueTokenPair(user: SafeUser, familyId = crypto.randomUUID()): Promise<TokenPair> {
    const accessToken = signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });
    const refreshToken = generateOpaqueRefreshToken();
    const tokenHash = hashRefreshToken(refreshToken);
    const expiresAt = new Date(Date.now() + parseDurationToMs(env.JWT_REFRESH_EXPIRES_IN));

    await this.authRepo.createRefreshToken({
      userId: user.id,
      tokenHash,
      familyId,
      expiresAt,
    });

    return { accessToken, refreshToken };
  }

  async register(input: RegisterInput, meta: RequestMeta = {}): Promise<AuthResponse> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const existing = await this.authRepo.findUserByEmail(normalizedEmail);
    if (existing) {
      throw new ConflictError('An account with this email already exists', 'EMAIL_ALREADY_EXISTS');
    }

    const passwordHash = await hashPassword(input.password);
    let user: SafeUser;
    try {
      user = await this.authRepo.createUser({
        name: input.name.trim(),
        email: normalizedEmail,
        passwordHash,
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('An account with this email already exists', 'EMAIL_ALREADY_EXISTS');
      }
      throw err;
    }

    const tokens = await this.issueTokenPair(user);

    await this.auditService.record({
      actorId: user.id,
      action: 'USER_REGISTERED',
      entityType: 'User',
      entityId: user.id,
      metadata: { email: user.email, role: user.role },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { user, tokens };
  }

  async login(input: LoginInput, meta: RequestMeta = {}): Promise<AuthResponse> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const userRecord = await this.authRepo.findUserByEmail(normalizedEmail);

    if (!userRecord) {
      await this.auditService.record({
        actorId: null,
        action: 'USER_LOGIN_FAILED',
        entityType: 'User',
        entityId: normalizedEmail,
        metadata: { email: normalizedEmail, reason: 'USER_NOT_FOUND' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    const passwordValid = await verifyPassword(input.password, userRecord.passwordHash);
    if (!passwordValid) {
      await this.auditService.record({
        actorId: userRecord.id,
        action: 'USER_LOGIN_FAILED',
        entityType: 'User',
        entityId: userRecord.id,
        metadata: { email: normalizedEmail, reason: 'INVALID_PASSWORD' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    if (!userRecord.isActive) {
      throw new ForbiddenError('Account is deactivated', 'ACCOUNT_DISABLED');
    }

    const safeUser: SafeUser = {
      id: userRecord.id,
      email: userRecord.email,
      name: userRecord.name,
      role: userRecord.role,
      isActive: userRecord.isActive,
      createdAt: userRecord.createdAt,
    };

    const tokens = await this.issueTokenPair(safeUser);

    await this.auditService.record({
      actorId: safeUser.id,
      action: 'USER_LOGIN_SUCCESS',
      entityType: 'User',
      entityId: safeUser.id,
      metadata: { email: safeUser.email },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { user: safeUser, tokens };
  }

  async refresh(rawRefreshToken: string, meta: RequestMeta = {}): Promise<AuthResponse> {
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const stored = await this.authRepo.findRefreshTokenWithUser(tokenHash);

    if (!stored) {
      throw new UnauthorizedError('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
    }

    if (stored.revokedAt !== null) {
      await this.authRepo.revokeTokenFamily(stored.familyId);
      await this.auditService.record({
        actorId: stored.userId,
        action: 'REFRESH_TOKEN_REUSE_DETECTED',
        entityType: 'RefreshToken',
        entityId: stored.id,
        metadata: { familyId: stored.familyId, email: stored.user.email },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedError(
        'Refresh token reuse detected; session revoked',
        'TOKEN_REUSE_DETECTED',
      );
    }

    if (stored.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedError('Refresh token has expired', 'REFRESH_TOKEN_EXPIRED');
    }

    if (!stored.user.isActive) {
      throw new ForbiddenError('Account is deactivated', 'ACCOUNT_DISABLED');
    }

    const newRefreshToken = generateOpaqueRefreshToken();
    const newTokenHash = hashRefreshToken(newRefreshToken);
    const expiresAt = new Date(Date.now() + parseDurationToMs(env.JWT_REFRESH_EXPIRES_IN));

    await this.authRepo.rotateRefreshToken(stored.id, stored.familyId, {
      userId: stored.userId,
      tokenHash: newTokenHash,
      familyId: stored.familyId,
      expiresAt,
    });

    const accessToken = signAccessToken({
      sub: stored.user.id,
      email: stored.user.email,
      role: stored.user.role,
    });

    await this.auditService.record({
      actorId: stored.userId,
      action: 'TOKEN_REFRESHED',
      entityType: 'RefreshToken',
      entityId: stored.id,
      metadata: { familyId: stored.familyId, email: stored.user.email },
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      user: stored.user,
      tokens: {
        accessToken,
        refreshToken: newRefreshToken,
      },
    };
  }

  async logout(userId: string, rawRefreshToken: string, meta: RequestMeta = {}): Promise<void> {
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const stored = await this.authRepo.findRefreshTokenWithUser(tokenHash);

    if (stored && stored.userId === userId) {
      await this.authRepo.revokeTokenFamily(stored.familyId);
      await this.auditService.record({
        actorId: userId,
        action: 'USER_LOGOUT',
        entityType: 'RefreshToken',
        entityId: stored.id,
        metadata: { familyId: stored.familyId, email: stored.user.email },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }
  }

  async getProfile(userId: string): Promise<SafeUser> {
    const user = await this.authRepo.findSafeUserById(userId);
    if (!user) {
      throw new NotFoundError('User not found', 'USER_NOT_FOUND');
    }
    return user;
  }
}
