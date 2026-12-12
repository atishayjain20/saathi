import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { ADMIN_ONLY_KEY } from './admin-only.decorator';
import { ALLOW_BANNED_KEY } from './allow-banned.decorator';
import { IS_PUBLIC_KEY } from './public.decorator';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly users: UsersService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest();
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new UnauthorizedException();
    let userId: string;
    try {
      userId = (await this.jwt.verifyAsync(token)).sub;
    } catch {
      throw new UnauthorizedException();
    }

    // Role and ban status come from the database, not from the token.
    const allowBanned = this.reflector.getAllAndOverride<boolean>(ALLOW_BANNED_KEY, [context.getHandler(), context.getClass()]);
    const user = await this.users.loadActiveUser(userId, allowBanned);
    const adminOnly = this.reflector.getAllAndOverride<boolean>(ADMIN_ONLY_KEY, [context.getHandler(), context.getClass()]);
    if (adminOnly && user.role !== 'ADMIN') throw new ForbiddenException();
    request.user = user;
    return true;
  }
}
