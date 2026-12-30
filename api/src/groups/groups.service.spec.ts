import { GroupsService } from './groups.service';

const HOST = 'host';
const ME = 'user-me';
const ASKER = 'asker';
const TRIP = 'trip-1';
// 2026-12-12 15:30 in India.
const NOW = new Date('2026-12-12T10:00:00Z');

const tripRow = (overrides = {}) => ({
  id: TRIP,
  ownerId: HOST,
  isGroup: true,
  status: 'OPEN',
  lookingFor: 'ANY',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  dateFrom: new Date('2026-12-20T00:00:00Z'),
  dateTo: new Date('2026-12-25T00:00:00Z'),
  dateFlex: 'WEEKENDS',
  includeNearby: false,
  mode: 'BUS',
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  owner: { id: HOST, name: 'Hema Rao', photoKey: 'photos/h', photoEtag: '"h"' },
  ...overrides,
});
const asker = (overrides = {}) => ({ gender: 'FEMALE', verificationStatus: 'APPROVED', bannedAt: null, deletedAt: null, ...overrides });
const pendingRow = (overrides = {}) => ({ tripId: TRIP, userId: ASKER, status: 'PENDING', lookingFor: 'ANY', user: asker(), ...overrides });
const member = (userId: string, gender = 'FEMALE') => ({ tripId: TRIP, userId, status: 'MEMBER', lookingFor: null, user: { id: userId, gender } });
const lockedKeys = (prisma: { $executeRaw: jest.Mock }) => prisma.$executeRaw.mock.calls.map((call) => call[1]);

function setup() {
  const prisma = {
    trip: { findFirst: jest.fn().mockResolvedValue(tripRow()) },
    tripMember: {
      findFirst: jest.fn().mockResolvedValue({ ...member(ME), trip: tripRow() }),
      findUnique: jest.fn().mockResolvedValue(pendingRow()),
      findMany: jest.fn().mockResolvedValue([member(HOST), member('m2')]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    block: { count: jest.fn().mockResolvedValue(0) },
    message: { count: jest.fn().mockResolvedValue(0) },
    groupMessage: {
      findFirst: jest.fn().mockResolvedValue({ id: 'msg-0', createdAt: NOW }),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'msg-1', createdAt: NOW, deletedAt: null, ...data })),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn().mockResolvedValue('https://photo') };
  const realtime = { emit: jest.fn() };
  const push = { notify: jest.fn() };
  const reviews = { ratingsFor: jest.fn().mockResolvedValue(new Map()) };
  const service = new GroupsService(prisma as never, storage as never, realtime as never, push as never, reviews as never);
  return { service, prisma, storage, realtime, push, reviews };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

const rejection = (promise: Promise<unknown>) => promise.then(() => undefined, (error) => error as { status: number; response: { message: string } });

describe('GroupsService.approve', () => {
  it('answers 404 unless the caller hosts this group trip, and looks the trip up by host and isGroup', async () => {
    const { service, prisma } = setup();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(service.approve(ME, TRIP, ASKER)).rejects.toMatchObject({ status: 404 });

    expect(prisma.trip.findFirst.mock.calls[0][0].where).toEqual({ id: TRIP, ownerId: ME, isGroup: true });
  });

  it('works under the group lock: the lock is taken before anything is read, so two approvals for the last seat cannot both pass', async () => {
    const { service, prisma } = setup();

    await service.approve(HOST, TRIP, ASKER);

    expect(lockedKeys(prisma)).toEqual([`group:${TRIP}`]);
    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.trip.findFirst.mock.invocationCallOrder[0]);
    expect(prisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.tripMember.findMany.mock.invocationCallOrder[0]);
  });

  it('approves a PENDING request only if it is still PENDING (the write decides a race), tells everyone, and pushes the requester', async () => {
    const { service, prisma, realtime, push } = setup();
    prisma.tripMember.findMany.mockResolvedValue([member(HOST), member('m2')]);

    await service.approve(HOST, TRIP, ASKER);

    expect(prisma.tripMember.updateMany).toHaveBeenCalledWith({
      where: { tripId: TRIP, userId: ASKER, status: 'PENDING' },
      data: { status: 'MEMBER', lastReadAt: NOW },
    });
    expect(prisma.tripMember.updateManyAndReturn).not.toHaveBeenCalled(); // 3 of 6: nobody else is declined
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining([HOST, 'm2', ASKER]), 'group-updated', { tripId: TRIP });
    expect(push.notify).toHaveBeenCalledTimes(1);
    expect(push.notify).toHaveBeenCalledWith([ASKER], { title: "You're in", body: 'Hema added you to the Manali group', url: `groups/${TRIP}`, tag: `group-${TRIP}` });
  });

  it('the 6th member fills the group: every other PENDING request is declined in the same transaction and those people get the "group is full" push', async () => {
    const { service, prisma, push, realtime } = setup();
    prisma.tripMember.findMany.mockResolvedValue([HOST, 'm2', 'm3', 'm4', 'm5'].map((id) => member(id)));
    prisma.tripMember.updateManyAndReturn.mockResolvedValue([{ tripId: TRIP, userId: 'late-1' }, { tripId: TRIP, userId: 'late-2' }]);

    await service.approve(HOST, TRIP, ASKER);

    expect(prisma.tripMember.updateManyAndReturn.mock.calls[0][0]).toMatchObject({ where: { tripId: TRIP, status: 'PENDING' }, data: { status: 'DECLINED' } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(push.notify).toHaveBeenCalledWith(['late-1', 'late-2'], { title: 'Join request', body: 'The Manali group is now full', url: 'requests', tag: `group-${TRIP}` });
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining(['late-1', 'late-2', ASKER]), 'group-updated', { tripId: TRIP });
  });

  it('a 7th seat is refused with 409 "This group is full", and nobody is changed', async () => {
    const { service, prisma, push } = setup();
    prisma.tripMember.findMany.mockResolvedValue(['a', 'b', 'c', 'd', 'e', 'f'].map((id) => member(id)));

    const error = await rejection(service.approve(HOST, TRIP, ASKER));

    expect(error).toMatchObject({ status: 409, response: { message: 'This group is full' } });
    expect(prisma.tripMember.updateMany).not.toHaveBeenCalled();
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('answers 409 "no longer available" when there is no row or it is not PENDING (declined, left, removed, already a member)', async () => {
    for (const row of [null, pendingRow({ status: 'DECLINED' }), pendingRow({ status: 'LEFT' }), pendingRow({ status: 'REMOVED' }), pendingRow({ status: 'MEMBER' })]) {
      const { service, prisma, push } = setup();
      prisma.tripMember.findUnique.mockResolvedValue(row);

      await expect(service.approve(HOST, TRIP, ASKER)).rejects.toMatchObject({ status: 409, response: { message: 'This request is no longer available' } });
      expect(prisma.tripMember.updateMany).not.toHaveBeenCalled();
      expect(push.notify).not.toHaveBeenCalled();
    }
  });

  it('answers 409 "no longer available" when a parallel decline, block or leave won the write', async () => {
    const { service, prisma, push, realtime } = setup();
    prisma.tripMember.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.approve(HOST, TRIP, ASKER)).rejects.toMatchObject({ status: 409, response: { message: 'This request is no longer available' } });
    expect(prisma.tripMember.updateManyAndReturn).not.toHaveBeenCalled();
    expect(push.notify).not.toHaveBeenCalled();
    expect(realtime.emit).not.toHaveBeenCalledWith(expect.anything(), 'group-updated', expect.anything());
  });

  it('answers 409 "This trip has ended" when the trip is closed or its dates have passed, and changes nothing', async () => {
    for (const trip of [tripRow({ status: 'CLOSED' }), tripRow({ dateTo: new Date('2026-12-11T00:00:00Z') })]) {
      const { service, prisma } = setup();
      prisma.trip.findFirst.mockResolvedValue(trip);

      await expect(service.approve(HOST, TRIP, ASKER)).rejects.toMatchObject({ status: 409, response: { message: 'This trip has ended' } });
      expect(prisma.tripMember.updateMany).not.toHaveBeenCalled();
    }
  });

  describe('everything is checked again, because time has passed: a failed check DECLINES the row, gives the host 409 "no longer available", and pushes nobody', () => {
    const declinedWrite = { where: { tripId: TRIP, userId: ASKER, status: 'PENDING' }, data: { status: 'DECLINED' } };

    it.each([
      ['a block between the requester and a current member since the request', (p: ReturnType<typeof setup>['prisma']) => p.block.count.mockResolvedValue(1)],
      ['the group preference no longer allows the requester', (p: ReturnType<typeof setup>['prisma']) => p.trip.findFirst.mockResolvedValue(tripRow({ lookingFor: 'WOMEN' })) && p.tripMember.findUnique.mockResolvedValue(pendingRow({ user: asker({ gender: 'MALE' }) }))],
      ['the requester\'s own preference does not allow a current member (a woman-only requester, a man in the group)', (p: ReturnType<typeof setup>['prisma']) => p.tripMember.findUnique.mockResolvedValue(pendingRow({ lookingFor: 'WOMEN' })) && p.tripMember.findMany.mockResolvedValue([member(HOST), member('m2', 'MALE')])],
      ['the requester was banned', (p: ReturnType<typeof setup>['prisma']) => p.tripMember.findUnique.mockResolvedValue(pendingRow({ user: asker({ bannedAt: NOW }) }))],
      ['the requester deleted their account', (p: ReturnType<typeof setup>['prisma']) => p.tripMember.findUnique.mockResolvedValue(pendingRow({ user: asker({ deletedAt: NOW, gender: null }) }))],
      ['the requester is not verified any more', (p: ReturnType<typeof setup>['prisma']) => p.tripMember.findUnique.mockResolvedValue(pendingRow({ user: asker({ verificationStatus: 'PENDING' }) }))],
    ])('%s', async (_name, change) => {
      const { service, prisma, push } = setup();
      change(prisma);

      await expect(service.approve(HOST, TRIP, ASKER)).rejects.toMatchObject({ status: 409, response: { message: 'This request is no longer available' } });

      expect(prisma.tripMember.updateMany).toHaveBeenCalledWith(declinedWrite);
      expect(prisma.tripMember.updateMany).toHaveBeenCalledTimes(1);
      expect(push.notify).not.toHaveBeenCalled();
    });

    it('the block check looks at every current member in both directions', async () => {
      const { service, prisma } = setup();
      await service.approve(HOST, TRIP, ASKER);
      expect(prisma.block.count.mock.calls[0][0].where).toEqual({
        OR: [
          { blockerId: ASKER, blockedId: { in: [HOST, 'm2'] } },
          { blockerId: { in: [HOST, 'm2'] }, blockedId: ASKER },
        ],
      });
    });
  });
});

describe('GroupsService.decline', () => {
  it('answers 404 unless the caller hosts the group', async () => {
    const { service, prisma } = setup();
    prisma.trip.findFirst.mockResolvedValue(null);
    await expect(service.decline(ME, TRIP, ASKER)).rejects.toMatchObject({ status: 404 });
  });

  it('declines a PENDING row (final), tells the group and pushes the requester', async () => {
    const { service, prisma, push, realtime } = setup();

    await service.decline(HOST, TRIP, ASKER);

    expect(prisma.tripMember.updateMany).toHaveBeenCalledWith({ where: { tripId: TRIP, userId: ASKER, status: 'PENDING' }, data: { status: 'DECLINED' } });
    expect(push.notify).toHaveBeenCalledWith([ASKER], { title: 'Join request', body: 'Your request to join the Manali trip was not accepted', url: 'requests', tag: `group-${TRIP}` });
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining([HOST, ASKER]), 'group-updated', { tripId: TRIP });
  });

  it('answers 409 when the request is not PENDING any more, with no push', async () => {
    const { service, prisma, push } = setup();
    prisma.tripMember.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.decline(HOST, TRIP, ASKER)).rejects.toMatchObject({ status: 409, response: { message: 'This request is no longer available' } });
    expect(push.notify).not.toHaveBeenCalled();
  });
});

describe('GroupsService.leave', () => {
  it('a member leaves and a pending requester withdraws: the row becomes LEFT (final), under the group lock, and the group is told without a push', async () => {
    const { service, prisma, push, realtime } = setup();

    await service.leave(ME, TRIP);

    expect(prisma.tripMember.findFirst.mock.calls[0][0].where).toEqual({ tripId: TRIP, userId: ME, status: { in: ['MEMBER', 'PENDING'] } });
    expect(prisma.tripMember.updateMany).toHaveBeenCalledWith({ where: { tripId: TRIP, userId: ME, status: { in: ['MEMBER', 'PENDING'] } }, data: { status: 'LEFT' } });
    expect(lockedKeys(prisma)).toEqual([`group:${TRIP}`]);
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining([HOST, ME]), 'group-updated', { tripId: TRIP });
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('ends the live location the person shared in this group, in the same transaction', async () => {
    const { service, prisma } = setup();

    await service.leave(ME, TRIP);

    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ audience: 'GROUP', tripId: TRIP, ownerId: ME });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('answers 404 to anyone with no MEMBER or PENDING row: strangers, and people who already left, were declined or were removed', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue(null);
    await expect(service.leave(ME, TRIP)).rejects.toMatchObject({ status: 404, response: { message: 'Group not found' } });
    expect(prisma.tripMember.updateMany).not.toHaveBeenCalled();
  });

  it('the host cannot leave: 400 "As the host, close the trip to end the group"', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue({ ...member(HOST), trip: tripRow() });
    await expect(service.leave(HOST, TRIP)).rejects.toMatchObject({ status: 400, response: { message: 'As the host, close the trip to end the group' } });
    expect(prisma.tripMember.updateMany).not.toHaveBeenCalled();
  });
});

describe('GroupsService.remove', () => {
  it('the host removes a member: the row becomes REMOVED (final) and the group is told, no push', async () => {
    const { service, prisma, push, realtime } = setup();

    await service.remove(HOST, TRIP, 'm2');

    expect(prisma.tripMember.updateMany).toHaveBeenCalledWith({ where: { tripId: TRIP, userId: 'm2', status: 'MEMBER' }, data: { status: 'REMOVED' } });
    expect(lockedKeys(prisma)).toEqual([`group:${TRIP}`]);
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining([HOST, 'm2']), 'group-updated', { tripId: TRIP });
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('ends the live location the removed person shared in this group, in the same transaction', async () => {
    const { service, prisma } = setup();

    await service.remove(HOST, TRIP, 'm2');

    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ audience: 'GROUP', tripId: TRIP, ownerId: 'm2' });
  });

  it('answers 404 unless the caller is the host, 400 when the host removes themselves, 409 when the person is not a member', async () => {
    const notHost = setup();
    notHost.prisma.trip.findFirst.mockResolvedValue(null);
    await expect(notHost.service.remove(ME, TRIP, 'm2')).rejects.toMatchObject({ status: 404 });

    const self = setup();
    await expect(self.service.remove(HOST, TRIP, HOST)).rejects.toMatchObject({ status: 400, response: { message: 'You cannot remove yourself' } });
    expect(self.prisma.tripMember.updateMany).not.toHaveBeenCalled();

    const gone = setup();
    gone.prisma.tripMember.updateMany.mockResolvedValue({ count: 0 });
    await expect(gone.service.remove(HOST, TRIP, 'nobody')).rejects.toMatchObject({ status: 409, response: { message: 'This person is not in the group' } });
  });
});

describe('GroupsService: a stranger gets 404 on every group route', () => {
  it('get, messages, send, leave, and the host routes all answer 404 "Group not found" to someone who is not in the group', async () => {
    const { service, prisma, realtime, push } = setup();
    prisma.tripMember.findFirst.mockResolvedValue(null);
    prisma.trip.findFirst.mockResolvedValue(null);
    prisma.tripMember.findUnique.mockResolvedValue(null);

    const calls = [
      service.get('stranger', TRIP),
      service.listMessages('stranger', TRIP, { limit: 50 }),
      service.sendMessage('stranger', TRIP, 'hello'),
      service.leave('stranger', TRIP),
      service.approve('stranger', TRIP, ASKER),
      service.decline('stranger', TRIP, ASKER),
      service.remove('stranger', TRIP, ASKER),
    ];
    const errors = await Promise.all(calls.map(rejection));

    expect(errors.map((error) => error?.status)).toEqual(Array(7).fill(404));
    expect(prisma.groupMessage.create).not.toHaveBeenCalled();
    expect(prisma.groupMessage.findMany).not.toHaveBeenCalled();
    expect(realtime.emit).not.toHaveBeenCalled();
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('a person who left, was declined or removed (no MEMBER row) is treated like a stranger by the chat and the detail page', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue(null);
    await expect(service.get(ME, TRIP)).rejects.toMatchObject({ status: 404 });
    expect(prisma.tripMember.findFirst.mock.calls[0][0].where).toEqual({ tripId: TRIP, userId: ME, status: 'MEMBER' });
  });
});

describe('GroupsService.list', () => {
  const row = (overrides = {}) => ({ ...member(ME), createdAt: new Date('2026-12-02T00:00:00Z'), lastReadAt: new Date('2026-12-10T00:00:00Z'), trip: tripRow(), ...overrides });
  const answerSql = (prisma: ReturnType<typeof setup>['prisma'], unread: object[], last: object[]) =>
    prisma.$queryRaw.mockImplementation((strings: TemplateStringsArray) => Promise.resolve(strings.join('?').includes('count(') ? unread : last));

  it('lists my groups in the agreed shape, with counts, unread and the last message', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue([row()]);
    prisma.tripMember.groupBy.mockResolvedValue([
      { tripId: TRIP, status: 'MEMBER', _count: { _all: 3 } },
      { tripId: TRIP, status: 'PENDING', _count: { _all: 2 } },
    ]);
    answerSql(prisma, [{ tripId: TRIP, unread: 4 }], [{ tripId: TRIP, id: 'm9', senderId: HOST, body: 'See you', createdAt: new Date('2026-12-11T00:00:00Z'), deletedAt: null }]);

    const items = await service.list(ME);

    expect(items).toEqual([
      {
        tripId: TRIP,
        trip: { sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' }, destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' }, dateFrom: '2026-12-20', dateTo: '2026-12-25', dateFlex: 'WEEKENDS', includeNearby: false, mode: 'BUS' },
        host: { id: HOST, name: 'Hema Rao', photoUrl: 'https://photo' },
        myStatus: 'MEMBER',
        isHost: false,
        ended: false,
        memberCount: 3,
        maxMembers: 6,
        pendingCount: 0, // only the host sees the number of requests
        unreadCount: 4,
        lastMessage: { id: 'm9', senderId: HOST, body: 'See you', deleted: false, createdAt: '2026-12-11T00:00:00.000Z' },
      },
    ]);
    expect(prisma.tripMember.findMany.mock.calls[0][0].where).toMatchObject({ userId: ME, trip: { isGroup: true } });
  });

  it('shows the host the number of requests waiting', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue([row({ userId: HOST })]);
    prisma.tripMember.groupBy.mockResolvedValue([{ tripId: TRIP, status: 'PENDING', _count: { _all: 2 } }, { tripId: TRIP, status: 'MEMBER', _count: { _all: 1 } }]);

    const [item] = (await service.list(HOST)) as { isHost: boolean; pendingCount: number }[];

    expect(item).toMatchObject({ isHost: true, pendingCount: 2 });
  });

  it('a pending request shows the group without unread and last message; an ended group is marked ended, with neither', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue([
      row({ status: 'PENDING', tripId: 'pending-trip', trip: tripRow({ id: 'pending-trip' }) }),
      row({ tripId: 'ended-trip', trip: tripRow({ id: 'ended-trip', status: 'CLOSED' }) }),
    ]);
    answerSql(prisma, [{ tripId: 'pending-trip', unread: 9 }, { tripId: 'ended-trip', unread: 9 }], [{ tripId: 'ended-trip', id: 'm1', senderId: HOST, body: 'old', createdAt: NOW, deletedAt: null }]);

    const items = (await service.list(ME)) as { tripId: string; myStatus: string; ended: boolean; unreadCount: number; lastMessage: unknown }[];

    const byTrip = Object.fromEntries(items.map((item) => [item.tripId, item]));
    expect(byTrip['pending-trip']).toMatchObject({ myStatus: 'PENDING', ended: false, unreadCount: 0, lastMessage: null });
    expect(byTrip['ended-trip']).toMatchObject({ myStatus: 'MEMBER', ended: true, unreadCount: 0, lastMessage: null });
  });

  it('asks for MEMBER rows of any trip (ended groups stay in the list) and PENDING rows only of open, not-ended trips', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue([]);
    await service.list(ME);
    expect(prisma.tripMember.findMany.mock.calls[0][0].where.OR).toEqual([
      { status: 'MEMBER' },
      { status: 'PENDING', trip: { status: 'OPEN', dateTo: { gte: new Date('2026-12-12T00:00:00Z') } } },
    ]);
  });

  it('puts the group with the latest activity first and returns at most 50', async () => {
    const { service, prisma } = setup();
    const rows = Array.from({ length: 55 }, (_, i) => row({ tripId: `t${i}`, createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)), trip: tripRow({ id: `t${i}` }) }));
    prisma.tripMember.findMany.mockResolvedValue(rows);
    answerSql(prisma, [], [{ tripId: 't0', id: 'm', senderId: HOST, body: 'x', createdAt: new Date('2026-12-11T00:00:00Z'), deletedAt: null }]);

    const items = (await service.list(ME)) as { tripId: string }[];

    expect(items).toHaveLength(50);
    expect(items[0].tripId).toBe('t0'); // a message beats the newest join
    expect(items[1].tripId).toBe('t54');
  });

  it('the unread and last-message queries leave out messages from people with a block with me, and my own messages are never unread', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue([row()]);

    await service.list(ME);

    const sql = prisma.$queryRaw.mock.calls.map((call) => (call[0] as TemplateStringsArray).join('?'));
    expect(sql).toHaveLength(2);
    for (const text of sql) expect(text).toContain('"Block"');
    expect(sql.find((text) => text.includes('count('))).toContain('"lastReadAt"');
    expect(sql.find((text) => text.includes('count('))).toMatch(/"senderId" <> /);
  });
});

describe('GroupsService.get', () => {
  const detailRow = () => ({ ...member(ME), trip: tripRow() });
  const memberUser = (id: string, overrides = {}) => ({
    tripId: TRIP,
    userId: id,
    status: 'MEMBER',
    user: { id, name: `Name ${id}`, dob: new Date('1995-04-10T00:00:00Z'), gender: 'FEMALE', photoKey: 'photos/x', photoEtag: '"p"', verificationStatus: 'APPROVED', deletedAt: null, phone: '+919000000001', ...overrides },
  });

  it('answers the detail with the members (host flagged), and no pending list for a member', async () => {
    const { service, prisma, reviews } = setup();
    prisma.tripMember.findFirst.mockResolvedValue(detailRow());
    prisma.tripMember.findMany.mockResolvedValue([memberUser(HOST), memberUser(ME)]);
    reviews.ratingsFor.mockResolvedValue(new Map([[HOST, { average: 4.5, count: 6 }]]));

    const detail = (await service.get(ME, TRIP)) as { members: { id: string; isHost: boolean; rating: unknown; isDemo: boolean }[]; pending: unknown[]; isHost: boolean };

    expect(detail.isHost).toBe(false);
    expect(detail.pending).toEqual([]);
    expect(detail.members.map((m) => [m.id, m.isHost])).toEqual([[HOST, true], [ME, false]]);
    expect(detail.members[0].rating).toEqual({ average: 4.5, count: 6 });
    expect(JSON.stringify(detail)).not.toMatch(/phone|\+91/);
    expect(prisma.tripMember.findMany.mock.calls.every((call) => call[0].where.status !== 'PENDING')).toBe(true);
  });

  it('shows the host each requester as a full card profile, oldest request first', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue({ ...member(HOST), trip: tripRow() });
    prisma.tripMember.findMany.mockImplementation(({ where }) =>
      Promise.resolve(
        where.status === 'PENDING'
          ? [{ ...memberUser('p1', { bio: 'Hi', languages: ['Hindi'], homeCity: { id: 3, name: 'Delhi', state: 'Delhi' }, interests: ['FOOD'], travelStyle: 'BUDGET', sleepHabit: null, smoking: null, drinking: null, prompts: [{ promptId: 'ASK_ME', answer: 'Trains' }], instagram: 'p1.travels' }), status: 'PENDING', createdAt: new Date('2026-12-05T00:00:00Z') }]
          : [memberUser(HOST)],
      ),
    );

    const detail = (await service.get(HOST, TRIP)) as { pending: { user: object; requestedAt: string }[] };

    expect(detail.pending).toEqual([
      {
        user: { id: 'p1', name: 'Name p1', age: 31, gender: 'FEMALE', homeCity: { id: 3, name: 'Delhi', state: 'Delhi' }, languages: ['Hindi'], bio: 'Hi', photoUrl: 'https://photo', verified: true, rating: null,
          travelStyle: 'BUDGET', sleepHabit: null, smoking: null, drinking: null, interests: ['FOOD'], prompts: [{ promptId: 'ASK_ME', answer: 'Trains' }], instagramLinked: true },
        requestedAt: '2026-12-05T00:00:00.000Z',
      },
    ]);
    expect(JSON.stringify(detail)).not.toContain('p1.travels'); // the handle stays private until a match
    const pendingQuery = prisma.tripMember.findMany.mock.calls.map((call) => call[0]).find((args) => args.where.status === 'PENDING');
    expect(pendingQuery.orderBy).toEqual({ createdAt: 'asc' });
  });
});

describe('GroupsService.listMessages', () => {
  it('answers 403 "This group has ended" when the trip is closed', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue({ ...member(ME), trip: tripRow({ status: 'CLOSED' }) });
    await expect(service.listMessages(ME, TRIP, { limit: 50 })).rejects.toMatchObject({ status: 403, response: { message: 'This group has ended' } });
    expect(prisma.groupMessage.findMany).not.toHaveBeenCalled();
  });

  it('a trip whose dates passed still has its chat open', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue({ ...member(ME), trip: tripRow({ dateTo: new Date('2026-12-01T00:00:00Z') }) });
    await expect(service.listMessages(ME, TRIP, { limit: 50 })).resolves.toEqual([]);
  });

  it('returns the group\'s messages oldest first in the shared message shape, hides messages from people with a block with me, and marks the group read', async () => {
    const { service, prisma } = setup();
    prisma.groupMessage.findMany.mockResolvedValue([
      { id: 'b', senderId: HOST, body: 'second', createdAt: new Date('2026-12-12T09:00:00Z'), deletedAt: null },
      { id: 'a', senderId: 'gone', body: '', createdAt: new Date('2026-12-12T08:00:00Z'), deletedAt: new Date() },
    ]);

    const messages = await service.listMessages(ME, TRIP, { limit: 50 });

    expect(messages).toEqual([
      { id: 'a', senderId: 'gone', body: null, deleted: true, createdAt: '2026-12-12T08:00:00.000Z' },
      { id: 'b', senderId: HOST, body: 'second', deleted: false, createdAt: '2026-12-12T09:00:00.000Z' },
    ]);
    expect(prisma.groupMessage.findMany.mock.calls[0][0]).toEqual({
      where: { tripId: TRIP, sender: { blocksMade: { none: { blockedId: ME } }, blocksReceived: { none: { blockerId: ME } } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
    expect(prisma.tripMember.updateMany).toHaveBeenCalledWith({ where: { tripId: TRIP, userId: ME, status: 'MEMBER' }, data: { lastReadAt: NOW } });
  });

  it('pages by a cursor that must belong to this group (400 "Unknown message" otherwise)', async () => {
    const { service, prisma } = setup();
    prisma.groupMessage.findFirst.mockResolvedValueOnce({ id: 'cur', createdAt: new Date('2026-12-12T08:00:00Z') });
    await service.listMessages(ME, TRIP, { before: 'cur', limit: 50 });
    expect(prisma.groupMessage.findFirst.mock.calls[0][0].where).toEqual({ id: 'cur', tripId: TRIP });
    expect(prisma.groupMessage.findMany.mock.calls[0][0].where.OR).toEqual([
      { createdAt: { lt: new Date('2026-12-12T08:00:00Z') } },
      { createdAt: new Date('2026-12-12T08:00:00Z'), id: { lt: 'cur' } },
    ]);

    prisma.groupMessage.findFirst.mockResolvedValueOnce(null);
    await expect(service.listMessages(ME, TRIP, { before: 'other-group', limit: 50 })).rejects.toMatchObject({ status: 400, response: { message: 'Unknown message' } });
  });
});

describe('GroupsService.sendMessage', () => {
  const recipients = (...ids: string[]) => ids.map((id) => ({ userId: id }));

  it('answers 403 "This group has ended" when the trip is closed, and stores nothing', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue({ ...member(ME), trip: tripRow({ status: 'CLOSED' }) });
    await expect(service.sendMessage(ME, TRIP, 'hi')).rejects.toMatchObject({ status: 403, response: { message: 'This group has ended' } });
    expect(prisma.groupMessage.create).not.toHaveBeenCalled();
  });

  it('takes the sender lock (shared with 1:1 chat) and then the group lock, before counting and storing', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue(recipients(ME, HOST));

    await service.sendMessage(ME, TRIP, 'hi');

    expect(lockedKeys(prisma)).toEqual([`messages:${ME}`, `group:${TRIP}`]);
    expect(prisma.$executeRaw.mock.invocationCallOrder[1]).toBeLessThan(prisma.groupMessage.create.mock.invocationCallOrder[0]);
  });

  it('answers 429 when 1:1 and group messages together reach 30 in the last minute (one shared limit)', async () => {
    const { service, prisma } = setup();
    prisma.message.count.mockResolvedValue(20);
    prisma.groupMessage.count.mockResolvedValue(10);

    await expect(service.sendMessage(ME, TRIP, 'hi')).rejects.toMatchObject({ status: 429, response: 'You are sending messages too fast' });

    const since = new Date(NOW.getTime() - 60_000);
    expect(prisma.message.count.mock.calls[0][0].where).toEqual({ senderId: ME, createdAt: { gte: since } });
    expect(prisma.groupMessage.count.mock.calls[0][0].where).toEqual({ senderId: ME, createdAt: { gte: since } });
    expect(prisma.groupMessage.create).not.toHaveBeenCalled();
    // 29 together is still allowed.
    prisma.message.count.mockResolvedValue(19);
    prisma.tripMember.findMany.mockResolvedValue(recipients(ME, HOST));
    await expect(service.sendMessage(ME, TRIP, 'hi')).resolves.toMatchObject({ body: 'hi' });
  });

  it('stores the message, marks the group read for the sender, and returns the shared message shape', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findMany.mockResolvedValue(recipients(ME, HOST));

    const message = await service.sendMessage(ME, TRIP, 'hi');

    expect(prisma.groupMessage.create).toHaveBeenCalledWith({ data: { tripId: TRIP, senderId: ME, body: 'hi' } });
    expect(message).toEqual({ id: 'msg-1', senderId: ME, body: 'hi', deleted: false, createdAt: NOW.toISOString() });
    expect(prisma.tripMember.updateMany).toHaveBeenCalledWith({ where: { tripId: TRIP, userId: ME }, data: { lastReadAt: NOW } });
  });

  it('sends the group-message event only to current members without a block with the sender (the sender included, for other tabs)', async () => {
    const { service, prisma, realtime } = setup();
    prisma.tripMember.findMany.mockResolvedValue(recipients(ME, HOST, 'm3'));

    const message = await service.sendMessage(ME, TRIP, 'hi');

    expect(prisma.tripMember.findMany.mock.calls[0][0]).toEqual({
      where: { tripId: TRIP, status: 'MEMBER', user: { blocksMade: { none: { blockedId: ME } }, blocksReceived: { none: { blockerId: ME } } } },
      select: { userId: true },
    });
    expect(realtime.emit).toHaveBeenCalledTimes(1);
    expect(realtime.emit).toHaveBeenCalledWith([ME, HOST, 'm3'], 'group-message', { tripId: TRIP, message });
  });

  it('pushes only the members whose push was claimed by the one conditional UPDATE, with the destination and first name only, never the text', async () => {
    const { service, prisma, push } = setup();
    prisma.tripMember.findMany.mockResolvedValue(recipients(ME, HOST, 'm3'));
    prisma.$queryRaw.mockResolvedValue([{ userId: HOST }]); // m3 is in the quiet window
    prisma.tripMember.findFirst.mockResolvedValue({ ...member(ME), user: { id: ME, name: 'Meera Kapoor' }, trip: tripRow() });

    await service.sendMessage(ME, TRIP, 'my secret plan');

    const sql = (prisma.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toContain('UPDATE "TripMember"');
    expect(sql).toContain('RETURNING "userId"');
    expect(sql).toContain('"lastPushedAt"');
    expect(sql).toContain('"lastReadAt"');
    const values = prisma.$queryRaw.mock.calls[0].slice(1);
    expect(values).toEqual(expect.arrayContaining([TRIP, [HOST, 'm3']])); // the sender is never a candidate
    expect(values).not.toContainEqual(expect.arrayContaining([ME]));
    expect(push.notify).toHaveBeenCalledTimes(1);
    expect(push.notify).toHaveBeenCalledWith([HOST], { title: 'Manali group', body: 'Meera sent a message', url: `groups/${TRIP}`, tag: `group-${TRIP}` });
    expect(JSON.stringify(push.notify.mock.calls)).not.toContain('secret');
  });

  it('sends no push when nobody was claimed', async () => {
    const { service, prisma, push } = setup();
    prisma.tripMember.findMany.mockResolvedValue(recipients(ME, HOST));
    prisma.$queryRaw.mockResolvedValue([]);
    await service.sendMessage(ME, TRIP, 'hi');
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('no event and no push when the send fails', async () => {
    const { service, prisma, push, realtime } = setup();
    prisma.message.count.mockResolvedValue(30);
    await expect(service.sendMessage(ME, TRIP, 'hi')).rejects.toBeDefined();
    expect(realtime.emit).not.toHaveBeenCalled();
    expect(push.notify).not.toHaveBeenCalled();
  });
});
