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
    tripMember: { updateManyAndReturn: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
    locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn().mockResolvedValue('https://photo') };
  const realtime = { emitCancelled: jest.fn(), emit: jest.fn() };
  return { prisma, storage, realtime, service: new BlocksService(prisma as never, storage as never, realtime as never) };
}

describe('BlocksService.block', () => {
  it('answers 400 for yourself, 404 for an unknown or deleted user', async () => {
    await expect(setup().service.block(ME, ME)).rejects.toMatchObject({ status: 400 });
    await expect(setup(null).service.block(ME, OTHER)).rejects.toMatchObject({ status: 404 });
    await expect(setup({ id: OTHER, deletedAt: new Date() }).service.block(ME, OTHER)).rejects.toMatchObject({ status: 404 });
  });

  it('stores the block once (a repeat is fine) and cancels the ACCEPTED matches between the two, in one transaction', async () => {
    const { service, prisma, realtime } = setup();

    await service.block(ME, OTHER);

    expect(realtime.emitCancelled).toHaveBeenCalledWith([{ id: 'r1', fromUserId: ME, toUserId: OTHER }]);

    expect(prisma.block.createMany.mock.calls[0][0]).toEqual({ data: [{ blockerId: ME, blockedId: OTHER }], skipDuplicates: true });
    expect(prisma.request.updateManyAndReturn.mock.calls[0][0]).toEqual({
      where: {
        status: 'ACCEPTED',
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

describe('BlocksService.block: live location', () => {
  it('ends, in the block transaction, the location shared in the cancelled matches and by whoever was taken out of a group', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.updateManyAndReturn.mockResolvedValueOnce([{ tripId: 't1', userId: OTHER }]).mockResolvedValue([]);

    await service.block(ME, OTHER);

    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ audience: 'MATCH', requestId: { in: ['r1'] } }, { audience: 'GROUP', tripId: 't1', ownerId: OTHER }],
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

describe('BlocksService.block: group trips', () => {
  const wheres = (prisma: ReturnType<typeof setup>['prisma']) => prisma.tripMember.updateManyAndReturn.mock.calls.map((call) => call[0].where);

  it('ends the membership of a member who has a block with the host, in either direction, in the same transaction as the block', async () => {
    const { service, prisma } = setup();
    const order: string[] = [];
    prisma.block.createMany.mockImplementation(async () => {
      order.push('block');
      return { count: 1 };
    });
    prisma.tripMember.updateManyAndReturn.mockImplementation(async () => {
      order.push('members');
      return [];
    });

    await service.block(ME, OTHER);

    expect(order.slice(0, 2)).toEqual(['block', 'members']);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(wheres(prisma)).toContainEqual({ userId: OTHER, status: 'MEMBER', trip: { ownerId: ME, isGroup: true } }); // I host, they are in
    expect(wheres(prisma)).toContainEqual({ userId: ME, status: 'MEMBER', trip: { ownerId: OTHER, isGroup: true } }); // they host, I am in
  });

  it('declines a pending join request when a current member has a block with the requester', async () => {
    const { service, prisma } = setup();

    await service.block(ME, OTHER);

    expect(wheres(prisma)).toContainEqual({ userId: ME, status: 'PENDING', trip: { isGroup: true, members: { some: { userId: OTHER, status: 'MEMBER' } } } });
    expect(wheres(prisma)).toContainEqual({ userId: OTHER, status: 'PENDING', trip: { isGroup: true, members: { some: { userId: ME, status: 'MEMBER' } } } });
  });

  it('leaves two members of a group that neither of them hosts in it: nothing removes a MEMBER unless the other person is the host', async () => {
    const { service, prisma } = setup();
    await service.block(ME, OTHER);
    for (const where of wheres(prisma)) {
      if (where.status === 'MEMBER') expect([ME, OTHER]).toContain(where.trip.ownerId);
    }
  });

  it('after the commit, tells the people of every group that changed (and the people who changed)', async () => {
    const { service, prisma, realtime } = setup();
    prisma.tripMember.updateManyAndReturn.mockResolvedValueOnce([{ tripId: 't1', userId: OTHER }]).mockResolvedValue([]);
    prisma.tripMember.findMany.mockResolvedValue([{ tripId: 't1', userId: ME }, { tripId: 't1', userId: 'm3' }]);

    await service.block(ME, OTHER);

    expect(realtime.emit).toHaveBeenCalledWith([ME, 'm3', OTHER], 'group-updated', { tripId: 't1' });
  });

  it('a failed block sends no group event', async () => {
    const { service, realtime } = setup(null);
    await expect(service.block(ME, OTHER)).rejects.toBeDefined();
    expect(realtime.emit).not.toHaveBeenCalled();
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
