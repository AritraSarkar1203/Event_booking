import type { RefreshToken, Role, User } from '@prisma/client';
import { UnauthorizedError } from '../../common/errors.js';
import { prisma } from '../../config/database.js';

export type SafeUser = Pick<User, 'id' | 'email' | 'name' | 'role' | 'isActive' | 'createdAt'>;

export const safeUserSelect = {
  id: true,
  email: true,
  name: true,
  role: true,
  isActive: true,
  createdAt: true,
} as const;

export interface CreateUserData {
  email: string;
  passwordHash: string;
  name: string;
  role?: Role;
}

export interface CreateRefreshTokenData {
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
}

export class AuthRepository {
  async findUserByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { email } });
  }

  async findSafeUserById(id: string): Promise<SafeUser | null> {
    return prisma.user.findUnique({
      where: { id },
      select: safeUserSelect,
    });
  }

  async createUser(data: CreateUserData): Promise<SafeUser> {
    return prisma.user.create({
      data: {
        email: data.email,
        passwordHash: data.passwordHash,
        name: data.name,
        role: data.role ?? 'USER',
      },
      select: safeUserSelect,
    });
  }

  async createRefreshToken(data: CreateRefreshTokenData): Promise<RefreshToken> {
    return prisma.refreshToken.create({ data });
  }

  async findRefreshTokenWithUser(
    tokenHash: string,
  ): Promise<(RefreshToken & { user: SafeUser }) | null> {
    return prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: safeUserSelect,
        },
      },
    });
  }

  async rotateRefreshToken(
    oldTokenId: string,
    familyId: string,
    newTokenData: CreateRefreshTokenData,
  ): Promise<RefreshToken> {
    return prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: {
          id: oldTokenId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      if (revoked.count !== 1) {
        await tx.refreshToken.updateMany({
          where: { familyId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        throw new UnauthorizedError('Refresh token reuse detected', 'TOKEN_REUSE_DETECTED');
      }

      return tx.refreshToken.create({
        data: newTokenData,
      });
    });
  }

  async revokeTokenFamily(familyId: string): Promise<void> {
    await prisma.refreshToken.updateMany({
      where: {
        familyId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
}
