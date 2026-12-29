import { createHash } from 'node:crypto';
import { LocationService } from './location.service';

const NOW = new Date('2026-12-29T10:00:00.000Z');
const OWNER = 'owner';
const OTHER = 'other';
const REQ = '11111111-1111-4111-8111-111111111111';
const TRIP = '22222222-2222-4222-8222-222222222222';
const KEY = 'device-key-value';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000);

const share = (overrides = {}) => ({
  id: 'share-1',
  ownerId: OWNER,
  audience: 'MATCH',
  requestId: REQ,
  tripId: null,
  deviceKeyHash: sha256(KEY),
  linkTokenHash: null,
  expiresAt: new Date(NOW.getTime() + 3_600_000),
  lat: null,
  lng: null,
  accuracyM: null,
  pointAt: null,
  createdAt: NOW,
  owner: { bannedAt: null, deletedAt: null },
  ...overrides,
});

function setup() {
  const prisma = {
    locationShare: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(share()),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'share-new', createdAt: NOW, lat: null, lng: null, accuracyM: null, pointAt: null, ...data, requestId: data.requestId ?? null, tripId: data.tripId ?? null, linkTokenHash: data.linkTokenHash ?? null })),
    },
    request: {
      findFirst: jest.fn().mockResolvedValue({ status: 'ACCEPTED', fromUserId: OWNER, toUserId: OTHER }),
      findUnique: jest.fn().mockResolvedValue({ fromUserId: OWNER, toUserId: OTHER }),
    },
    tripMember: {
      findFirst: jest.fn().mockResolvedValue({ userId: OWNER, trip: { status: 'OPEN' } }),
      findMany: jest.fn().mockResolvedValue([{ userId: OTHER }]),
    },
    block: { count: jest.fn().mockResolvedValue(0) },
    user: { findUnique: jest.fn().mockResolvedValue({ name: 'Asha Rao' }) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const realtime = { emit: jest.fn() };
  const push = { notify: jest.fn() };
  return { prisma, realtime, push, service: new LocationService(prisma as never, realtime as never, push as never) };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

const matchDto = { audience: 'MATCH' as const, requestId: REQ, durationHours: 4 };
const groupDto = { audience: 'GROUP' as const, tripId: TRIP, durationHours: 1 };
const linkDto = { audience: 'LINK' as const, durationHours: 8 };

describe('LocationService.start', () => {
  it('stores only sha256 hashes, returns the raw device key once, and sets expiresAt from the duration', async () => {
    const { service, prisma } = setup();

    const result = await service.start(OWNER, matchDto);

    expect(result.deviceKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result).not.toHaveProperty('linkToken');
    const data = prisma.locationShare.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ ownerId: OWNER, audience: 'MATCH', requestId: REQ, deviceKeyHash: sha256(result.deviceKey), expiresAt: new Date(NOW.getTime() + 4 * 3_600_000) });
    expect(JSON.stringify(data)).not.toContain(result.deviceKey);
    expect(JSON.stringify(result.share)).not.toMatch(/Hash/);
  });

  it('a LINK start also returns a link token, stored only as a hash, different from the device key', async () => {
    const { service, prisma } = setup();

    const result = await service.start(OWNER, linkDto);

    expect(result.linkToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.linkToken).not.toBe(result.deviceKey);
    const data = prisma.locationShare.create.mock.calls[0][0].data;
    expect(data.linkTokenHash).toBe(sha256(result.linkToken!));
    expect(JSON.stringify(data)).not.toContain(result.linkToken);
    expect(data.expiresAt).toEqual(new Date(NOW.getTime() + 8 * 3_600_000));
    expect(prisma.request.findFirst).not.toHaveBeenCalled();
    expect(prisma.tripMember.findFirst).not.toHaveBeenCalled();
  });

  it('takes the per-person lock first, sweeps expired rows, and creates in one transaction', async () => {
    const { service, prisma } = setup();
    const order: string[] = [];
    prisma.$executeRaw.mockImplementation(async () => void order.push('lock'));
    prisma.locationShare.deleteMany.mockImplementation(async () => (order.push('sweep'), { count: 0 }));
    prisma.locationShare.create.mockImplementation(async () => (order.push('create'), share()));

    await service.start(OWNER, linkDto);

    expect(order).toEqual(['lock', 'sweep', 'create']);
    expect(prisma.$executeRaw.mock.calls[0].slice(1)).toEqual([`location:${OWNER}`]);
    expect(prisma.locationShare.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('replaces the person\'s share for the same target only (chat, group, or the link)', async () => {
    for (const [dto, target] of [
      [matchDto, { requestId: REQ, tripId: null }],
      [groupDto, { requestId: null, tripId: TRIP }],
      [linkDto, { requestId: null, tripId: null }],
    ] as const) {
      const { service, prisma } = setup();
      await service.start(OWNER, dto);
      expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ ownerId: OWNER, audience: dto.audience, ...target });
    }
  });

  it('answers 409 when the person already has 3 after replacing, and creates nothing', async () => {
    const { service, prisma } = setup();
    prisma.locationShare.count.mockResolvedValue(3);

    await expect(service.start(OWNER, linkDto)).rejects.toMatchObject({ status: 409, response: { message: 'You can share with up to 3 at a time' } });
    expect(prisma.locationShare.create).not.toHaveBeenCalled();
    prisma.locationShare.count.mockResolvedValue(2);
    await expect(service.start(OWNER, linkDto)).resolves.toBeDefined();
  });

  it('MATCH: 404 for a stranger or an unknown request, 403 for a closed chat, 404 when a block exists', async () => {
    const stranger = setup();
    stranger.prisma.request.findFirst.mockResolvedValue(null);
    await expect(stranger.service.start(OWNER, matchDto)).rejects.toMatchObject({ status: 404 });
    expect(stranger.prisma.request.findFirst.mock.calls[0][0].where).toEqual({ id: REQ, OR: [{ fromUserId: OWNER }, { toUserId: OWNER }] });

    const closed = setup();
    closed.prisma.request.findFirst.mockResolvedValue({ status: 'CANCELLED', fromUserId: OWNER, toUserId: OTHER });
    await expect(closed.service.start(OWNER, matchDto)).rejects.toMatchObject({ status: 403, response: { message: 'This chat is closed' } });

    const blocked = setup();
    blocked.prisma.block.count.mockResolvedValue(1);
    await expect(blocked.service.start(OWNER, matchDto)).rejects.toMatchObject({ status: 404 });
    expect(blocked.prisma.locationShare.create).not.toHaveBeenCalled();
  });

  it('GROUP: 404 unless the person is a current MEMBER of a group trip, 403 when the group has ended', async () => {
    const outsider = setup();
    outsider.prisma.tripMember.findFirst.mockResolvedValue(null);
    await expect(outsider.service.start(OWNER, groupDto)).rejects.toMatchObject({ status: 404 });
    expect(outsider.prisma.tripMember.findFirst.mock.calls[0][0].where).toEqual({ tripId: TRIP, userId: OWNER, status: 'MEMBER', trip: { isGroup: true } });

    const ended = setup();
    ended.prisma.tripMember.findFirst.mockResolvedValue({ trip: { status: 'CLOSED' } });
    await expect(ended.service.start(OWNER, groupDto)).rejects.toMatchObject({ status: 403, response: { message: 'This group has ended' } });
  });

  it('400 when the target does not fit the audience: MATCH needs requestId only, GROUP tripId only, LINK none', async () => {
    const { service, prisma } = setup();
    for (const dto of [
      { audience: 'MATCH', durationHours: 1 },
      { audience: 'MATCH', requestId: REQ, tripId: TRIP, durationHours: 1 },
      { audience: 'GROUP', requestId: REQ, durationHours: 1 },
      { audience: 'GROUP', durationHours: 1 },
      { audience: 'LINK', tripId: TRIP, durationHours: 1 },
    ] as const) {
      await expect(service.start(OWNER, dto as never)).rejects.toMatchObject({ status: 400 });
    }
    expect(prisma.locationShare.create).not.toHaveBeenCalled();
  });

  it('after the commit: tells the other person and pushes the first name only, once; a LINK pushes nobody', async () => {
    const { service, realtime, push } = setup();

    const { share: started } = await service.start(OWNER, matchDto);

    expect(realtime.emit).toHaveBeenCalledWith([OTHER], 'location-updated', { share: expect.objectContaining({ id: started.id, ownerId: OWNER, lat: null, lng: null }), requestId: REQ, tripId: null });
    expect(push.notify).toHaveBeenCalledTimes(1);
    expect(push.notify).toHaveBeenCalledWith([OTHER], { title: 'Live location', body: 'Asha is sharing live location', url: `chat/${REQ}`, tag: `location-${started.id}` });

    const link = setup();
    await link.service.start(OWNER, linkDto);
    expect(link.push.notify).not.toHaveBeenCalled();
    expect(link.realtime.emit).not.toHaveBeenCalled();
  });

  it('GROUP: the audience is the current members without the owner and without anyone who has a block with the owner', async () => {
    const { service, prisma, push } = setup();
    prisma.tripMember.findMany.mockResolvedValue([{ userId: 'm1' }, { userId: 'm2' }]);

    await service.start(OWNER, groupDto);

    expect(prisma.tripMember.findMany.mock.calls[0][0].where).toEqual({
      tripId: TRIP,
      status: 'MEMBER',
      userId: { not: OWNER },
      user: { blocksMade: { none: { blockedId: OWNER } }, blocksReceived: { none: { blockerId: OWNER } } },
    });
    expect(push.notify.mock.calls[0][0]).toEqual(['m1', 'm2']);
    expect(push.notify.mock.calls[0][1].url).toBe(`groups/${TRIP}`);
  });

  it('a failed announcement never fails the start', async () => {
    const { service, prisma } = setup();
    prisma.request.findUnique.mockRejectedValue(new Error('db down'));
    await expect(service.start(OWNER, matchDto)).resolves.toBeDefined();
  });
});

describe('LocationService.point', () => {
  const body = { lat: 12.971_599_999, lng: 77.594_612_345, accuracyM: 18.5, at: ago(30).toISOString() };

  it('writes the latest point rounded to 5 decimals, then tells the other person', async () => {
    const { service, prisma, realtime } = setup();

    await service.point('share-1', KEY, body);

    expect(prisma.locationShare.updateMany).toHaveBeenCalledWith({
      where: { id: 'share-1', OR: [{ pointAt: null }, { pointAt: { lt: ago(30) } }] },
      data: { lat: 12.9716, lng: 77.59461, accuracyM: 18.5, pointAt: ago(30) },
    });
    expect(realtime.emit).toHaveBeenCalledWith([OTHER], 'location-updated', {
      share: { id: 'share-1', ownerId: OWNER, lat: 12.9716, lng: 77.59461, accuracyM: 18.5, pointAt: ago(30).toISOString(), expiresAt: expect.any(String) },
      requestId: REQ,
      tripId: null,
    });
  });

  it('404 without a usable key, 410 for a wrong key and for an id that no longer exists (the same answer, so nothing can be probed); nothing changes', async () => {
    for (const [key, status] of [[undefined, 404], ['', 404], ['x'.repeat(101), 404], ['wrong', 410]] as const) {
      const { service, prisma } = setup();
      await expect(service.point('share-1', key, body)).rejects.toMatchObject({ status });
      expect(prisma.locationShare.updateMany).not.toHaveBeenCalled();
      expect(prisma.locationShare.deleteMany).not.toHaveBeenCalled();
    }
    const gone = setup();
    gone.prisma.locationShare.findUnique.mockResolvedValue(null);
    await expect(gone.service.point('share-1', KEY, body)).rejects.toMatchObject({ status: 410 });
  });

  it('ignores a point older than the stored one, and accepts but does not write one less than 10 s after it', async () => {
    for (const at of [ago(120), ago(55), ago(60)]) {
      const { service, prisma, realtime } = setup();
      prisma.locationShare.findUnique.mockResolvedValue(share({ pointAt: ago(60), lat: 1, lng: 1 }));
      await service.point('share-1', KEY, { ...body, at: at.toISOString() });
      expect(prisma.locationShare.updateMany).not.toHaveBeenCalled();
      expect(realtime.emit).not.toHaveBeenCalled();
    }
    const exactly10 = setup();
    exactly10.prisma.locationShare.findUnique.mockResolvedValue(share({ pointAt: ago(60) }));
    await exactly10.service.point('share-1', KEY, { ...body, at: ago(50).toISOString() });
    expect(exactly10.prisma.locationShare.updateMany).toHaveBeenCalledTimes(1);
  });

  it('clamps a time in the future to now', async () => {
    const { service, prisma } = setup();

    await service.point('share-1', KEY, { ...body, at: new Date(NOW.getTime() + 3_600_000).toISOString() });

    expect(prisma.locationShare.updateMany.mock.calls[0][0].data.pointAt).toEqual(NOW);
  });

  it('sends no event when a parallel point already wrote a newer one (0 rows)', async () => {
    const { service, prisma, realtime } = setup();
    prisma.locationShare.updateMany.mockResolvedValue({ count: 0 });
    await service.point('share-1', KEY, body);
    expect(realtime.emit).not.toHaveBeenCalled();
  });

  it.each([
    ['expired', { expiresAt: ago(1) }, () => undefined],
    ['owner banned', { owner: { bannedAt: NOW, deletedAt: null } }, () => undefined],
    ['owner deleted', { owner: { bannedAt: null, deletedAt: NOW } }, () => undefined],
    ['match no longer accepted', {}, (prisma: ReturnType<typeof setup>['prisma']) => prisma.request.findFirst.mockResolvedValue(null)],
    ['block between the two', {}, (prisma: ReturnType<typeof setup>['prisma']) => prisma.block.count.mockResolvedValue(1)],
    ['owner left the group', { audience: 'GROUP', requestId: null, tripId: TRIP }, (prisma: ReturnType<typeof setup>['prisma']) => prisma.tripMember.findFirst.mockResolvedValue(null)],
  ])('%s: deletes the row, tells the audience it ended, and answers 410 without writing', async (_name, row, breakIt) => {
    const { service, prisma, realtime } = setup();
    prisma.locationShare.findUnique.mockResolvedValue(share(row));
    prisma.locationShare.findMany.mockResolvedValue([{ id: 'share-1', ownerId: OWNER, audience: 'MATCH', requestId: REQ, tripId: null }]);
    breakIt(prisma);

    await expect(service.point('share-1', KEY, body)).rejects.toMatchObject({ status: 410 });

    expect(prisma.locationShare.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['share-1'] } } });
    expect(prisma.locationShare.updateMany).not.toHaveBeenCalled();
    expect(realtime.emit).toHaveBeenCalledWith([OTHER], 'location-ended', { shareId: 'share-1', requestId: REQ, tripId: null });
  });

  it('a failed write answers 503 with no detail, so the database message (which can hold the values) never reaches the logs', async () => {
    const { service, prisma } = setup();
    prisma.locationShare.updateMany.mockRejectedValue(new Error('Invalid updateMany invocation lat: 12.97 lng: 77.59'));

    const error = await service.point('share-1', KEY, body).catch((e) => e);

    expect(error.status).toBe(503);
    expect(JSON.stringify([error.message, error.response])).not.toMatch(/12\.97|77\.59|invocation/);
  });
});

describe('LocationService.listFor', () => {
  it('needs exactly one of requestId and tripId', async () => {
    const { service } = setup();
    await expect(service.listFor(OTHER, {})).rejects.toMatchObject({ status: 400 });
    await expect(service.listFor(OTHER, { requestId: REQ, tripId: TRIP })).rejects.toMatchObject({ status: 400 });
  });

  it('MATCH: a stranger gets 404; the owner\'s own share and expired shares and banned or deleted owners are left out', async () => {
    const stranger = setup();
    stranger.prisma.request.findFirst.mockResolvedValue(null);
    await expect(stranger.service.listFor('stranger', { requestId: REQ })).rejects.toMatchObject({ status: 404 });

    const { service, prisma } = setup();
    prisma.locationShare.findMany.mockResolvedValue([share({ lat: 1.5, lng: 2.5, accuracyM: 9, pointAt: ago(30) })]);
    const views = await service.listFor(OTHER, { requestId: REQ });

    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({
      audience: 'MATCH',
      requestId: REQ,
      ownerId: { not: OTHER },
      expiresAt: { gt: NOW },
      owner: { bannedAt: null, deletedAt: null },
    });
    expect(views).toEqual([{ id: 'share-1', ownerId: OWNER, lat: 1.5, lng: 2.5, accuracyM: 9, pointAt: ago(30).toISOString(), expiresAt: expect.any(String) }]);
    expect(Object.keys(views[0])).not.toContain('deviceKeyHash');
  });

  it('MATCH: a match that is no longer ACCEPTED, or has a block, shows nothing and deletes the shares', async () => {
    for (const breakIt of [
      (prisma: ReturnType<typeof setup>['prisma']) => prisma.request.findFirst.mockResolvedValue({ status: 'CANCELLED', fromUserId: OWNER, toUserId: OTHER }),
      (prisma: ReturnType<typeof setup>['prisma']) => prisma.block.count.mockResolvedValue(1),
    ]) {
      const { service, prisma } = setup();
      prisma.locationShare.findMany.mockResolvedValue([]);
      breakIt(prisma);
      await expect(service.listFor(OTHER, { requestId: REQ })).resolves.toEqual([]);
      expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ audience: 'MATCH', requestId: REQ });
    }
  });

  it('GROUP: only current members read; the owner must still be a member, with no block with the viewer, and no banned or deleted owner', async () => {
    const outsider = setup();
    outsider.prisma.tripMember.findFirst.mockResolvedValue(null);
    await expect(outsider.service.listFor(OTHER, { tripId: TRIP })).rejects.toMatchObject({ status: 404 });

    const { service, prisma } = setup();
    await service.listFor(OTHER, { tripId: TRIP });
    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({
      audience: 'GROUP',
      tripId: TRIP,
      ownerId: { not: OTHER },
      expiresAt: { gt: NOW },
      owner: {
        bannedAt: null,
        deletedAt: null,
        blocksMade: { none: { blockedId: OTHER } },
        blocksReceived: { none: { blockerId: OTHER } },
        tripMemberships: { some: { tripId: TRIP, status: 'MEMBER' } },
      },
    });
  });

  it('GROUP: an ended group shows nothing and deletes the group\'s shares', async () => {
    const { service, prisma } = setup();
    prisma.tripMember.findFirst.mockResolvedValue({ trip: { status: 'CLOSED' } });
    await expect(service.listFor(OTHER, { tripId: TRIP })).resolves.toEqual([]);
    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ audience: 'GROUP', tripId: TRIP });
  });
});

describe('LocationService: sweep, mine, stop, end, link', () => {
  it('sweep deletes every share whose time has passed; "mine" sweeps first and lists only the owner\'s shares without secrets', async () => {
    const { service, prisma } = setup();
    prisma.locationShare.findMany.mockResolvedValue([share()]);

    const mine = await service.mine(OWNER);

    expect(prisma.locationShare.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: NOW } } });
    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ ownerId: OWNER });
    expect(Object.keys(mine[0]).sort()).toEqual(['audience', 'expiresAt', 'id', 'pointAt', 'requestId', 'tripId']);
  });

  it('the boot sweep never fails the boot', async () => {
    const { service, prisma } = setup();
    prisma.locationShare.deleteMany.mockRejectedValue(new Error('no table yet'));
    await expect(service.onModuleInit()).resolves.toBeUndefined();
  });

  it('stop deletes only the caller\'s share, so someone else\'s id changes nothing', async () => {
    const { service, prisma } = setup();
    prisma.locationShare.findMany.mockResolvedValue([]);
    await service.stop(OTHER, 'share-1');
    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ id: 'share-1', ownerId: OTHER });
  });

  it('end needs the device key: no usable key 404, a wrong key or a missing share is a quiet 204, the right key deletes', async () => {
    const wrong = setup();
    await expect(wrong.service.end('share-1', 'wrong')).resolves.toBeUndefined();
    await expect(wrong.service.end('share-1', undefined)).rejects.toMatchObject({ status: 404 });
    expect(wrong.prisma.locationShare.deleteMany).not.toHaveBeenCalled();

    const gone = setup();
    gone.prisma.locationShare.findUnique.mockResolvedValue(null);
    await expect(gone.service.end('share-1', KEY)).resolves.toBeUndefined();
    await expect(gone.service.end('share-1', undefined)).rejects.toMatchObject({ status: 404 });

    const ok = setup();
    ok.prisma.locationShare.findMany.mockResolvedValue([]);
    await ok.service.end('share-1', KEY);
    expect(ok.prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ id: 'share-1', deviceKeyHash: sha256(KEY) }); // the key is part of the match, so a wrong key deletes nothing
  });

  it('the family link shows the first name and the point only; 404 for a missing or unknown token, an expired share, and a banned or deleted owner', async () => {
    const { service, prisma } = setup();
    prisma.locationShare.findUnique.mockResolvedValue(share({ audience: 'LINK', lat: 1.5, lng: 2.5, accuracyM: 9, pointAt: ago(5), owner: { name: 'Asha Rao', bannedAt: null, deletedAt: null } }));

    const view = await service.viewByLink('token');

    expect(prisma.locationShare.findUnique.mock.calls[0][0].where).toEqual({ linkTokenHash: sha256('token') });
    expect(view).toEqual({ firstName: 'Asha', lat: 1.5, lng: 2.5, accuracyM: 9, pointAt: ago(5).toISOString(), expiresAt: expect.any(String) });

    await expect(service.viewByLink(undefined)).rejects.toMatchObject({ status: 404 });
    await expect(service.viewByLink('x'.repeat(101))).rejects.toMatchObject({ status: 404 });
    prisma.locationShare.findUnique.mockResolvedValue(null);
    await expect(service.viewByLink('token')).rejects.toMatchObject({ status: 404 });
    prisma.locationShare.findUnique.mockResolvedValue(share({ expiresAt: ago(1), owner: { name: 'A', bannedAt: null, deletedAt: null } }));
    await expect(service.viewByLink('token')).rejects.toMatchObject({ status: 404 });
    prisma.locationShare.findUnique.mockResolvedValue(share({ owner: { name: 'A', bannedAt: NOW, deletedAt: null } }));
    await expect(service.viewByLink('token')).rejects.toMatchObject({ status: 404 });
  });
});
