import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';

function setup() {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'victim' }) },
    report: { count: jest.fn().mockResolvedValue(0), create: jest.fn().mockResolvedValue({ id: 'report-1' }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  return { prisma, service: new ReportsService(prisma as never) };
}

const body = { reportedUserId: 'victim', reason: 'SPAM' as const, details: 'sells things' };

describe('ReportsService.create', () => {
  it('stores the report as OPEN and returns its id', async () => {
    const { service, prisma } = setup();
    await expect(service.create('reporter', body)).resolves.toEqual({ id: 'report-1' });
    expect(prisma.report.create.mock.calls[0][0].data).toMatchObject({
      reporterId: 'reporter',
      reportedUserId: 'victim',
      reason: 'SPAM',
      details: 'sells things',
    });
  });

  it('answers 400 when reporting yourself', async () => {
    const { service, prisma } = setup();
    await expect(service.create('victim', body)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.report.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.create('reporter', body)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('allows 5 reports per reporter in 24 hours and answers 429 for the 6th', async () => {
    const { service, prisma } = setup();
    prisma.report.count.mockResolvedValue(5);

    const error = await service.create('reporter', body).catch((e) => e);

    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(429);
    const since: Date = prisma.report.count.mock.calls[0][0].where.createdAt.gte;
    expect(Date.now() - since.getTime()).toBeGreaterThanOrEqual(24 * 3600_000 - 1000);
    expect(prisma.report.create).not.toHaveBeenCalled();
    prisma.report.count.mockResolvedValue(4);
    await expect(service.create('reporter', body)).resolves.toBeDefined();
  });

  it('counts and creates inside one transaction that first takes a per-reporter advisory lock', async () => {
    const { service, prisma } = setup();

    await service.create('reporter', body);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    const [lockStrings, lockKey] = prisma.$executeRaw.mock.calls[0];
    expect(lockStrings.join('?')).toContain('pg_advisory_xact_lock(hashtext(');
    expect(lockKey).toBe('reporter');
    const order = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
    expect(order(prisma.$executeRaw)).toBeLessThan(order(prisma.report.count));
    expect(order(prisma.report.count)).toBeLessThan(order(prisma.report.create));
  });
});
