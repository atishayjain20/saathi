import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'node:crypto';
import { TokenService } from './token.service';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const DAY = 24 * 60 * 60 * 1000;

function setup() {
  const prisma = {
    refreshToken: {
      create: jest.fn().mockResolvedValue({}),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    pushSubscription: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const jwt = new JwtService({ secret: 'test-secret-test-secret-test-secret' });
  const service = new TokenService(prisma as never, jwt);
  return { prisma, jwt, service };
}

describe('TokenService.issue', () => {
  it('returns a 15-minute JWT with sub and role, and a refresh token stored only as a hash for 30 days', async () => {
    const { prisma, jwt, service } = setup();

    const { accessToken, refreshToken } = await service.issue({ id: 'user-1', role: 'USER' });

    const payload = jwt.decode(accessToken);
    expect(payload).toMatchObject({ sub: 'user-1', role: 'USER' });
    expect(payload.exp - payload.iat).toBe(15 * 60);
    const stored = prisma.refreshToken.create.mock.calls[0][0].data;
    expect(stored.tokenHash).toBe(sha256(refreshToken));
    expect(JSON.stringify(stored)).not.toContain(refreshToken);
    expect(stored.userId).toBe('user-1');
    expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(30 * DAY - 5000);
    expect(stored.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * DAY);
  });

  it('issues a different random refresh token every time', async () => {
    const { service } = setup();
    const a = await service.issue({ id: 'user-1', role: 'USER' });
    const b = await service.issue({ id: 'user-1', role: 'USER' });
    expect(a.refreshToken).not.toBe(b.refreshToken);
  });
});

describe('TokenService.refresh', () => {
  const storedToken = (overrides = {}) => ({
    id: 'rt-1',
    userId: 'user-1',
    expiresAt: new Date(Date.now() + DAY),
    revokedAt: null,
    user: { id: 'user-1', role: 'USER', bannedAt: null },
    ...overrides,
  });

  it('rotates: revokes the presented token and issues a new pair', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken());

    const result = await service.refresh('raw-token');

    expect(prisma.refreshToken.findUnique.mock.calls[0][0].where).toEqual({ tokenHash: sha256('raw-token') });
    expect(prisma.refreshToken.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'rt-1', revokedAt: null },
    });
    expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
    expect(result.refreshToken).not.toBe('raw-token');
    expect(result.accessToken).toEqual(expect.any(String));
  });

  it('rejects an unknown token with 401 and issues nothing', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue(null);

    await expect(service.refresh('nope')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('rejects an expired token with 401', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken({ expiresAt: new Date(Date.now() - 1) }));

    await expect(service.refresh('raw-token')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('answers 403 for a banned user and rotates nothing', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken({ user: { id: 'user-1', role: 'USER', bannedAt: new Date() } }));

    const error = await service.refresh('raw-token').catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toEqual({ statusCode: 403, message: 'Your account has been suspended', error: 'Forbidden', code: 'ACCOUNT_SUSPENDED' });
    expect(prisma.refreshToken.updateMany).not.toHaveBeenCalled();
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('treats reuse of a rotated token as theft: revokes all of that user\'s tokens and returns 401', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken({ revokedAt: new Date() }));

    await expect(service.refresh('raw-token')).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('treats losing the rotation race (parallel use of the same token) as reuse', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue(storedToken());
    prisma.refreshToken.updateMany
      .mockResolvedValueOnce({ count: 0 }) // someone else revoked it first
      .mockResolvedValueOnce({ count: 3 }); // revoke-all

    await expect(service.refresh('raw-token')).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.refreshToken.updateMany).toHaveBeenLastCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();
  });
});

describe('TokenService.logout', () => {
  it('deletes the presented refresh token by its hash', async () => {
    const { prisma, service } = setup();

    await service.logout('raw-token');

    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { tokenHash: sha256('raw-token') } });
  });

  it('with a push endpoint, also deletes that device\'s subscription, but only for the token\'s own user', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue({ userId: 'user-1' });

    await service.logout('raw-token', 'https://fcm.googleapis.com/x');

    expect(prisma.refreshToken.findUnique).toHaveBeenCalledWith({ where: { tokenHash: sha256('raw-token') }, select: { userId: true } });
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { endpoint: 'https://fcm.googleapis.com/x', userId: 'user-1' } });
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalledWith({ where: { tokenHash: sha256('raw-token') } });
  });

  it('without a push endpoint, or with an unknown token, deletes no subscription and does not fail', async () => {
    const { prisma, service } = setup();
    prisma.refreshToken.findUnique.mockResolvedValue({ userId: 'user-1' });
    await service.logout('raw-token');
    prisma.refreshToken.findUnique.mockResolvedValue(null);
    await expect(service.logout('unknown', 'https://fcm.googleapis.com/x')).resolves.toBeUndefined();

    expect(prisma.pushSubscription.deleteMany).not.toHaveBeenCalled();
  });
});
