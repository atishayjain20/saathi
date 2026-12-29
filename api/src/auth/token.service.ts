import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AccountSuspendedException } from './account-suspended.exception';

const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

@Injectable()
export class TokenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async issue(user: { id: string; role: Role }) {
    const refreshToken = randomBytes(32).toString('base64url');
    await this.prisma.refreshToken.create({
      data: { userId: user.id, tokenHash: sha256(refreshToken), expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
    });
    const accessToken = await this.jwt.signAsync({ sub: user.id, role: user.role }, { expiresIn: '15m' });
    return { accessToken, refreshToken };
  }

  async refresh(refreshToken: string) {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
      include: { user: true },
    });
    if (!stored || stored.expiresAt <= new Date()) throw invalidRefreshToken();
    if (stored.user.bannedAt) throw new AccountSuspendedException();

    // Revoking is the rotation step. If it was already revoked, or a parallel request
    // revoked it first, someone is replaying a used token: end every session of this user.
    const rotated = stored.revokedAt
      ? { count: 0 }
      : await this.prisma.refreshToken.updateMany({
          where: { id: stored.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
    if (rotated.count === 0) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw invalidRefreshToken();
    }

    return this.issue(stored.user);
  }

  // pushEndpoint is the logging-out device's push address. It is removed only for the user the token belongs to.
  async logout(refreshToken: string, pushEndpoint?: string) {
    const tokenHash = sha256(refreshToken);
    const stored = pushEndpoint ? await this.prisma.refreshToken.findUnique({ where: { tokenHash }, select: { userId: true } }) : null;
    await this.prisma.refreshToken.deleteMany({ where: { tokenHash } });
    if (stored && pushEndpoint) await this.prisma.pushSubscription.deleteMany({ where: { endpoint: pushEndpoint, userId: stored.userId } });
  }
}

const invalidRefreshToken = () => new UnauthorizedException('Invalid refresh token');
