import { ForbiddenException, HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { OtpService } from './otp.service';

const SECRET = 'test-secret-test-secret-test-secret';
const hash = (code: string) => createHmac('sha256', SECRET).update(code).digest('hex');

function setup() {
  const prisma = {
    bannedPhone: { findFirst: jest.fn().mockResolvedValue(null) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
    otpCode: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const sms = { sendOtp: jest.fn().mockResolvedValue(undefined) };
  const config = { getOrThrow: () => SECRET };
  const service = new OtpService(prisma as never, sms as never, config as never);
  return { prisma, sms, service };
}

describe('OtpService.request', () => {
  it('sends a 6-digit code and stores only its hash, valid for 5 minutes', async () => {
    const { prisma, sms, service } = setup();
    const before = Date.now();

    await service.request('+919876543210');

    const [phone, code] = sms.sendOtp.mock.calls[0];
    expect(phone).toBe('+919876543210');
    expect(code).toMatch(/^\d{6}$/);
    const stored = prisma.otpCode.create.mock.calls[0][0].data;
    expect(stored.codeHash).toBe(hash(code));
    expect(JSON.stringify(stored)).not.toContain(code);
    expect(stored.expiresAt.getTime() - before).toBeGreaterThanOrEqual(5 * 60 * 1000 - 50);
    expect(stored.expiresAt.getTime() - before).toBeLessThanOrEqual(5 * 60 * 1000 + 1000);
  });

  it('answers 503 when the SMS cannot be sent, and takes the unsent code back so it does not count against the limits', async () => {
    const { prisma, sms, service } = setup();
    prisma.otpCode.create.mockResolvedValue({ id: 'otp-9' });
    sms.sendOtp.mockRejectedValue(new Error('MSG91 answered 401'));

    const error = await service.request('+919876543210').catch((e) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.message).toBe('We could not send the code. Please try again in a moment.');
    expect(prisma.otpCode.deleteMany).toHaveBeenCalledWith({ where: { id: 'otp-9' } });
  });

  it('rejects a banned phone with 403 and sends nothing', async () => {
    const { prisma, sms, service } = setup();
    prisma.bannedPhone.findFirst.mockResolvedValue({ phone: '+919876543210' });

    const error = await service.request('+919876543210').catch((e) => e);

    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toEqual({ statusCode: 403, message: 'Your account has been suspended', error: 'Forbidden', code: 'ACCOUNT_SUSPENDED' });
    expect(sms.sendOtp).not.toHaveBeenCalled();
    expect(prisma.otpCode.create).not.toHaveBeenCalled();
  });

  it('looks for a banned phone by the number or by its keyed hash, so a deleted account stays banned', async () => {
    const { prisma, service } = setup();

    await service.request('+919876543210');

    const phoneHash = createHmac('sha256', SECRET).update('+919876543210').digest('hex');
    expect(prisma.bannedPhone.findFirst.mock.calls[0][0].where).toEqual({ OR: [{ phone: '+919876543210' }, { phoneHash }] });
  });

  it('removes codes older than 48 hours while it is at it', async () => {
    const { prisma, service } = setup();
    const before = Date.now();

    await service.request('+919876543210');

    const cutoff = prisma.otpCode.deleteMany.mock.calls[0][0].where.createdAt.lt.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before - 48 * 60 * 60 * 1000 - 50);
    expect(cutoff).toBeLessThanOrEqual(Date.now() - 48 * 60 * 60 * 1000 + 50);
  });

  const sentAgo = (...minutes: number[]) => minutes.map((m) => ({ createdAt: new Date(Date.now() - m * 60 * 1000) }));

  it('allows 3 requests per phone in 10 minutes and rejects the 4th with 429', async () => {
    const { prisma, sms, service } = setup();
    prisma.otpCode.findMany.mockResolvedValue(sentAgo(1, 2, 9));

    const error = await service.request('+919876543210').catch((e) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(429);
    expect(sms.sendOtp).not.toHaveBeenCalled();
    expect(prisma.otpCode.create).not.toHaveBeenCalled();
  });

  it('does not count codes older than 10 minutes toward the short limit', async () => {
    const { prisma, sms, service } = setup();
    prisma.otpCode.findMany.mockResolvedValue(sentAgo(1, 2, 11, 30));

    await service.request('+919876543210');

    expect(sms.sendOtp).toHaveBeenCalledTimes(1);
  });

  it('caps a phone at 10 codes per day', async () => {
    const { prisma, sms, service } = setup();
    prisma.otpCode.findMany.mockResolvedValue(sentAgo(60, 120, 180, 240, 300, 360, 420, 480, 540, 600));

    const error = await service.request('+919876543210').catch((e) => e);

    expect(error.getStatus()).toBe(429);
    expect(sms.sendOtp).not.toHaveBeenCalled();
    const since: Date = prisma.otpCode.findMany.mock.calls[0][0].where.createdAt.gte;
    expect(Date.now() - since.getTime()).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000 - 1000);
  });

  it('allows the 10th code of the day', async () => {
    const { prisma, sms, service } = setup();
    prisma.otpCode.findMany.mockResolvedValue(sentAgo(60, 120, 180, 240, 300, 360, 420, 480, 540));

    await service.request('+919876543210');

    expect(sms.sendOtp).toHaveBeenCalledTimes(1);
  });

  it('counts and creates inside one transaction that first takes a per-phone advisory lock', async () => {
    const { prisma, service } = setup();

    await service.request('+919876543210');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const [lockStrings, lockPhone] = prisma.$executeRaw.mock.calls[0];
    expect(lockStrings.join('?')).toContain('pg_advisory_xact_lock(hashtext(');
    expect(lockPhone).toBe('+919876543210');
    const order = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
    expect(order(prisma.$executeRaw)).toBeLessThan(order(prisma.otpCode.findMany));
    expect(order(prisma.otpCode.findMany)).toBeLessThan(order(prisma.otpCode.create));
  });
});

describe('OtpService.verify', () => {
  const row = (overrides = {}) => ({
    id: 'otp-1',
    codeHash: hash('123456'),
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  });

  it('accepts the right code once and marks it consumed', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(row());

    await expect(service.verify('+919876543210', '123456')).resolves.toBeUndefined();

    const consume = prisma.otpCode.updateMany.mock.calls.find((c) => c[0].data.consumedAt);
    expect(consume?.[0].where).toEqual({ id: 'otp-1', consumedAt: null });
  });

  it('runs the beforeConsume check after the code is proven right and before it is used up', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(row());
    const consumed = () => prisma.otpCode.updateMany.mock.calls.some((c) => c[0].data.consumedAt);

    await expect(
      service.verify('+919876543210', '123456', async () => {
        expect(consumed()).toBe(false);
        throw new Error('stop here');
      }),
    ).rejects.toThrow('stop here');
    expect(consumed()).toBe(false); // the code is still usable

    await expect(service.verify('+919876543210', '000000', async () => { throw new Error('never runs'); })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a wrong code with 401', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(row());

    await expect(service.verify('+919876543210', '000000')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.otpCode.updateMany.mock.calls.some((c) => c[0].data.consumedAt)).toBe(false);
  });

  it('rejects an expired code even if it is correct', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(row({ expiresAt: new Date(Date.now() - 1) }));

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects when no code was requested', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(null);

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('counts every attempt against a limit of 5 and rejects the correct code once the limit is used up', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(row());
    prisma.otpCode.updateMany.mockResolvedValue({ count: 0 }); // the database found attempts >= 5

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);

    const attemptCall = prisma.otpCode.updateMany.mock.calls[0][0];
    expect(attemptCall.where).toEqual({ id: 'otp-1', consumedAt: null, attempts: { lt: 5 } });
    expect(attemptCall.data).toEqual({ attempts: { increment: 1 } });
  });

  it('rejects when the code was consumed by a parallel request', async () => {
    const { prisma, service } = setup();
    prisma.otpCode.findFirst.mockResolvedValue(row());
    prisma.otpCode.updateMany
      .mockResolvedValueOnce({ count: 1 }) // attempt counted
      .mockResolvedValueOnce({ count: 0 }); // consume lost the race

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

// With the MSG91 widget, MSG91 makes and checks the code. We store its request id and keep our own limits around it.
describe('OtpService with a provider-owned code', () => {
  function setupManaged() {
    const base = setup();
    const sms = { sendOtp: jest.fn().mockResolvedValue('req-1'), verifyOtp: jest.fn().mockResolvedValue(true) };
    base.prisma.otpCode.create.mockResolvedValue({ id: 'otp-1' });
    const config = { getOrThrow: () => SECRET };
    const service = new OtpService(base.prisma as never, sms as never, config as never);
    return { prisma: base.prisma, sms, service };
  }
  const row = (overrides = {}) => ({ id: 'otp-1', codeHash: 'req-1', expiresAt: new Date(Date.now() + 60_000), ...overrides });
  const consumed = (prisma: ReturnType<typeof setupManaged>['prisma']) => prisma.otpCode.updateMany.mock.calls.some((c) => c[0].data.consumedAt);

  it('asks the provider to send, makes no code of its own, and keeps the request id with the 5 minute expiry', async () => {
    const { prisma, sms, service } = setupManaged();
    const before = Date.now();

    await service.request('+919876543210');

    expect(sms.sendOtp).toHaveBeenCalledWith('+919876543210', '');
    const created = prisma.otpCode.create.mock.calls[0][0].data;
    expect(created.expiresAt.getTime() - before).toBeGreaterThanOrEqual(5 * 60 * 1000 - 50);
    expect(prisma.otpCode.update).toHaveBeenCalledWith({ where: { id: 'otp-1' }, data: { codeHash: 'req-1' } });
  });

  it('still applies the request limits', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findMany.mockResolvedValue([1, 2, 9].map((m) => ({ createdAt: new Date(Date.now() - m * 60 * 1000) })));

    const error = await service.request('+919876543210').catch((e) => e);

    expect(error.getStatus()).toBe(429);
    expect(sms.sendOtp).not.toHaveBeenCalled();
  });

  it('answers 503 and takes the row back when the provider cannot send', async () => {
    const { prisma, sms, service } = setupManaged();
    sms.sendOtp.mockRejectedValue(new Error('MSG91 answered 401'));

    const error = await service.request('+919876543210').catch((e) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.otpCode.deleteMany).toHaveBeenCalledWith({ where: { id: 'otp-1' } });
    expect(prisma.otpCode.update).not.toHaveBeenCalled();
  });

  it('answers 503 and takes the row back when the provider sends but returns no request id', async () => {
    const { prisma, sms, service } = setupManaged();
    sms.sendOtp.mockResolvedValue(undefined);

    await expect(service.request('+919876543210')).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.otpCode.deleteMany).toHaveBeenCalledWith({ where: { id: 'otp-1' } });
  });

  it('accepts a code the provider approves, counts the attempt, and consumes the row once', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row());

    await expect(service.verify('+919876543210', '123456')).resolves.toBeUndefined();

    expect(sms.verifyOtp).toHaveBeenCalledWith('req-1', '123456');
    expect(prisma.otpCode.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'otp-1', consumedAt: null, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    const consume = prisma.otpCode.updateMany.mock.calls.find((c) => c[0].data.consumedAt);
    expect(consume?.[0].where).toEqual({ id: 'otp-1', consumedAt: null });
  });

  it('rejects a code the provider refuses with the same 401 and does not consume the row', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row());
    sms.verifyOtp.mockResolvedValue(false);

    const error = await service.verify('+919876543210', '000000').catch((e) => e);

    expect(error).toBeInstanceOf(UnauthorizedException);
    expect(error.message).toBe('Invalid or expired code');
    expect(consumed(prisma)).toBe(false);
  });

  it('locks out after 5 attempts: the provider is not asked, even for the right code', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row());
    prisma.otpCode.updateMany.mockResolvedValue({ count: 0 }); // the database found attempts >= 5

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sms.verifyOtp).not.toHaveBeenCalled();
  });

  it('answers 503, not "wrong code", when the provider cannot be reached, and does not consume the row', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row());
    sms.verifyOtp.mockRejectedValue(new Error('MSG91 timed out'));

    const error = await service.verify('+919876543210', '123456').catch((e) => e);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect(error.message).toBe('We could not check the code. Please try again in a moment.');
    expect(consumed(prisma)).toBe(false);
  });

  it('rejects an expired row without asking the provider', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row({ expiresAt: new Date(Date.now() - 1) }));

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sms.verifyOtp).not.toHaveBeenCalled();
  });

  it('rejects a row whose request id is not stored yet without asking the provider', async () => {
    const { prisma, sms, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row({ codeHash: '' }));

    await expect(service.verify('+919876543210', '123456')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sms.verifyOtp).not.toHaveBeenCalled();
  });

  it('still runs beforeConsume after approval and before the row is used up', async () => {
    const { prisma, service } = setupManaged();
    prisma.otpCode.findFirst.mockResolvedValue(row());

    await expect(
      service.verify('+919876543210', '123456', async () => {
        expect(consumed(prisma)).toBe(false);
        throw new Error('stop here');
      }),
    ).rejects.toThrow('stop here');
    expect(consumed(prisma)).toBe(false);
  });
});
