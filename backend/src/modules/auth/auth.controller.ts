import type { Request, Response } from 'express';
import { UnauthorizedError } from '../../common/errors.js';
import type { LoginInput, LogoutInput, RefreshInput, RegisterInput } from './auth.schema.js';
import { AuthService, type RequestMeta } from './auth.service.js';

function getRequestMeta(req: Request): RequestMeta {
  return {
    ipAddress: req.ip ?? req.socket.remoteAddress ?? null,
    userAgent: req.get('user-agent') ?? null,
  };
}

export class AuthController {
  constructor(private readonly authService = new AuthService()) {}

  register = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.register(req.body as RegisterInput, getRequestMeta(req));
    res.status(201).json({
      success: true,
      data,
    });
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const data = await this.authService.login(req.body as LoginInput, getRequestMeta(req));
    res.status(200).json({
      success: true,
      data,
    });
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    const { refreshToken } = req.body as RefreshInput;
    const data = await this.authService.refresh(refreshToken, getRequestMeta(req));
    res.status(200).json({
      success: true,
      data,
    });
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const { refreshToken } = req.body as LogoutInput;
    await this.authService.logout(req.user.id, refreshToken, getRequestMeta(req));
    res.status(200).json({
      success: true,
      data: { message: 'Logged out successfully' },
    });
  };

  me = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new UnauthorizedError();
    }
    const data = await this.authService.getProfile(req.user.id);
    res.status(200).json({
      success: true,
      data,
    });
  };
}
