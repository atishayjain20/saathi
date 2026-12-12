import { BlocksService } from './blocks.service';

const ME = 'user-me';
const OTHER = 'user-other';

function setup(target: object | null = { id: OTHER, deletedAt: null }) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(target) },
    block: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    request: { updateManyAndReturn: jest.fn().mockResolvedValue([{ id: 'r1', fromUserId: 'user-me', toUserId: 'user-other' }]) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn().mockResolvedValue('https://photo') };
  const realtime = { emitCancelled: jest.fn() };
  return { prisma, storage, realtime, service: new BlocksService(prisma as never, storage as never, realtime as never) };
}

describe('BlocksService.block', () => {
  it('answers 400 for yourself, 404 for an unknown or deleted user', async () => {
    await expect(setup().service.block(ME, ME)).rejects.toMatchObject({ status: 400 });
    await expect(setup(null).service.block(ME, OTHER)).rejects.toMatchObject({ status: 404 });
    await expect(setup({ id: OTHER, deletedAt: new Date() }).service.block(ME, OTHER)).rejects.toMatchObject({ status: 404 });
  });

  it('stores the block once (a repeat is fine) and cancels PENDING and ACCEPTED requests between the two, in one transaction', async () => {
    const { service, prisma, realtime } = setup();

    await service.block(ME, OTHER);

    expect(realtime.emitCancelled).toHaveBeenCalledWith([{ id: 'r1', fromUserId: ME, toUserId: OTHER }]);

    expect(prisma.block.createMany.mock.calls[0][0]).toEqual({ data: [{ blockerId: ME, blockedId: OTHER }], skipDuplicates: true });
    expect(prisma.request.updateManyAndReturn.mock.calls[0][0]).toEqual({
      where: {
        status: { in: ['PENDING', 'ACCEPTED'] },
        OR: [
          { fromUserId: ME, toUserId: OTHER },
          { fromUserId: OTHER, toUserId: ME },
        ],
      },
      data: { status: 'CANCELLED' },
      select: { id: true, fromUserId: true, toUserId: true },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('BlocksService.unblock and list', () => {
  it('removes only the caller\'s own block', async () => {
    const { service, prisma } = setup();

    await service.unblock(ME, OTHER);

    expect(prisma.block.deleteMany.mock.calls[0][0]).toEqual({ where: { blockerId: ME, blockedId: OTHER } });
  });

  it('lists the caller\'s blocks with name, photo and date', async () => {
    const { service, prisma } = setup();
    prisma.block.findMany.mockResolvedValue([
      { blockedId: OTHER, createdAt: new Date('2026-12-12T09:00:00Z'), blocked: { name: 'Ravi', photoKey: 'photos/r.jpg', photoEtag: '"e"' } },
    ]);

    await expect(service.list(ME)).resolves.toEqual([
      { userId: OTHER, name: 'Ravi', photoUrl: 'https://photo', createdAt: '2026-12-12T09:00:00.000Z' },
    ]);
    expect(prisma.block.findMany.mock.calls[0][0].where).toEqual({ blockerId: ME, blocked: { deletedAt: null } });
  });
});
