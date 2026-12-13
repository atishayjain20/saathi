import { RequestsService } from './requests.service';

const ME = 'user-me';
const OTHER = 'user-other';
const TRIP = 'trip-1';
const REQ = 'req-1';
// 2026-12-12 15:30 in India.
const NOW = new Date('2026-12-12T10:00:00Z');

const senderRow = (overrides = {}) => ({ id: ME, gender: 'MALE', verificationStatus: 'APPROVED', ...overrides });
const tripRow = (overrides = {}) => ({
  id: TRIP,
  ownerId: OTHER,
  status: 'OPEN',
  dateTo: new Date('2026-12-25T00:00:00Z'),
  ...overrides,
});
const userRow = (id: string, overrides = {}) => ({
  id,
  name: `Name of ${id}`,
  phone: `+91900000${id.length}000`,
  dob: new Date('1995-04-10T00:00:00Z'),
  gender: 'FEMALE',
  photoKey: 'photos/x.jpg',
  photoEtag: '"p"',
  verificationStatus: 'APPROVED',
  deletedAt: null,
  ...overrides,
});
// By default ME sent the request and OTHER owns the trip.
const requestRow = (overrides = {}) => ({
  id: REQ,
  tripId: TRIP,
  fromUserId: ME,
  toUserId: OTHER,
  status: 'ACCEPTED',
  phoneSharedByFrom: false,
  phoneSharedByTo: false,
  createdAt: new Date('2026-12-12T09:00:00Z'),
  trip: {
    id: TRIP,
    sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
    destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
    dateFrom: new Date('2026-12-20T00:00:00Z'),
    dateTo: new Date('2026-12-25T00:00:00Z'),
    mode: 'BUS',
  },
  fromUser: userRow(ME, { gender: 'MALE', phone: '+919111111111' }),
  toUser: userRow(OTHER, { phone: '+919222222222' }),
  ...overrides,
});

function setup() {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(senderRow()) },
    trip: { findFirst: jest.fn().mockResolvedValue(tripRow()) },
    request: {
      findFirst: jest.fn().mockResolvedValue(requestRow()),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    message: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'msg-1', createdAt: NOW, ...data })),
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue({ id: 'msg-0' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    notification: {
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    block: { count: jest.fn().mockResolvedValue(0) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn(async (key: string | null) => (key ? 'https://photo' : null)) };
  const chat = { emit: jest.fn(), emitCancelled: jest.fn() };
  const service = new RequestsService(prisma as never, storage as never, chat as never);
  return { prisma, storage, chat, service };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

describe('RequestsService.cancel', () => {
  it('either participant moves ACCEPTED to CANCELLED with a conditional write and both are told live', async () => {
    for (const actor of [ME, OTHER]) {
      const { service, prisma, chat } = setup();

      await service.cancel(actor, REQ);

      expect(prisma.request.updateMany.mock.calls[0][0]).toEqual({ where: { id: REQ, status: 'ACCEPTED' }, data: { status: 'CANCELLED' } });
      expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'request-updated', { requestId: REQ, status: 'CANCELLED' });
    }
  });

  it('answers 404 for a stranger, and 409 without telling anyone when the match was already cancelled (0 rows updated)', async () => {
    const { service, prisma, chat } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    await expect(service.cancel('stranger', REQ)).rejects.toMatchObject({ status: 404 });

    prisma.request.findFirst.mockResolvedValue(requestRow());
    prisma.request.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.cancel(ME, REQ)).rejects.toMatchObject({ status: 409 });
    expect(chat.emit).not.toHaveBeenCalled();
  });
});

describe('RequestsService.get: phone visibility', () => {
  it.each([
    // status, sharedByFrom (me), sharedByTo (other), expected otherPhone
    ['ACCEPTED', false, true, '+919222222222'],
    ['ACCEPTED', true, false, null], // I shared, they did not
    ['ACCEPTED', false, false, null],
    ['ACCEPTED', true, true, '+919222222222'],
    ['CANCELLED', true, true, null], // sharing ends with the connection
    ['PENDING', true, true, null],
  ])('%s, I shared=%s, they shared=%s: otherPhone %s', async (status, byFrom, byTo, expected) => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status, phoneSharedByFrom: byFrom, phoneSharedByTo: byTo }));

    const view = await service.get(ME, REQ);

    expect(view).toMatchObject({ phoneSharedByMe: byFrom, phoneSharedByOther: byTo, otherPhone: expected });
  });

  it('reads the flags from the owner side when the owner is looking', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ phoneSharedByFrom: true, phoneSharedByTo: false }));

    const view = await service.get(OTHER, REQ);

    expect(view).toMatchObject({ phoneSharedByMe: false, phoneSharedByOther: true, otherPhone: '+919111111111' });
  });

  it('shows the item shape, and a deleted other user as a name-less, unverified stranger', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(
      requestRow({
        toUser: userRow(OTHER, { name: null, dob: null, gender: null, photoKey: null, photoEtag: null, phone: null, verificationStatus: 'NONE', deletedAt: new Date() }),
      }),
    );
    prisma.notification.groupBy.mockResolvedValue([{ requestId: REQ, _count: { _all: 1 } }]);

    const view = await service.get(ME, REQ);

    expect(view.otherUser).toEqual({ id: OTHER, name: null, age: null, gender: null, photoUrl: null, verified: false });
    expect(view.unreadCount).toBe(1);
    expect(view.trip).toEqual({
      id: TRIP,
      sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
      destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
      dateFrom: '2026-12-20',
      dateTo: '2026-12-25',
      mode: 'BUS',
    });
    expect(JSON.stringify(view)).not.toContain('"phone"');
  });

  it('answers 404 for a non-participant and for a pair where either side blocked the other', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    await expect(service.get('stranger', REQ)).rejects.toMatchObject({ status: 404 });

    prisma.request.findFirst.mockResolvedValue(requestRow());
    prisma.block.count.mockResolvedValue(1);
    await expect(service.get(ME, REQ)).rejects.toMatchObject({ status: 404 });
  });
});

describe('RequestsService.list', () => {
  it('lists matches from either side, newest first, 100 at most, leaving out pairs that blocked each other', async () => {
    const { service, prisma } = setup();

    await service.list(ME);

    const args = prisma.request.findMany.mock.calls[0][0];
    const notBlocked = { blocksMade: { none: { blockedId: ME } }, blocksReceived: { none: { blockerId: ME } } };
    expect(args.where).toEqual({ OR: [{ toUserId: ME, fromUser: notBlocked }, { fromUserId: ME, toUser: notBlocked }] });
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
    expect(args.take).toBe(100);
  });

  describe('lastMessage', () => {
    const rawMessage = (overrides = {}) => ({ id: 'm1', requestId: REQ, senderId: OTHER, body: 'see you there', createdAt: NOW, deletedAt: null, ...overrides });

    it('gives ACCEPTED matches the newest message in the message shape, and only ACCEPTED ids go to the query', async () => {
      const { service, prisma } = setup();
      prisma.request.findMany.mockResolvedValue([requestRow({ id: 'a1' }), requestRow({ id: 'c1', status: 'CANCELLED' }), requestRow({ id: 'a2' })]);
      prisma.$queryRaw.mockResolvedValue([rawMessage({ id: 'm1', requestId: 'a1' })]);

      const items = await service.list(ME);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw.mock.calls[0].slice(1)).toEqual([['a1', 'a2']]);
      expect(items.map((item) => item.lastMessage)).toEqual([
        { id: 'm1', senderId: OTHER, body: 'see you there', deleted: false, createdAt: NOW.toISOString() },
        null,
        null,
      ]);
    });

    it('hides the text of a deleted message', async () => {
      const { service, prisma } = setup();
      prisma.request.findMany.mockResolvedValue([requestRow()]);
      prisma.$queryRaw.mockResolvedValue([rawMessage({ requestId: REQ, deletedAt: NOW })]);

      const [item] = await service.list(ME);

      expect(item.lastMessage).toMatchObject({ body: null, deleted: true });
    });

    it('does not query when nothing is ACCEPTED', async () => {
      const { service, prisma } = setup();
      prisma.request.findMany.mockResolvedValue([requestRow({ status: 'CANCELLED' })]);

      const [item] = await service.list(ME);

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(item.lastMessage).toBeNull();
    });
  });
});

describe('RequestsService.sendMessage', () => {
  it('answers 404 for a non-participant, and 403 while the request is not ACCEPTED', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    await expect(service.sendMessage('stranger', REQ, 'hi')).rejects.toMatchObject({ status: 404 });

    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING' }));
    await expect(service.sendMessage(ME, REQ, 'hi')).rejects.toMatchObject({ status: 403 });
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('answers 403 when either side blocked the other', async () => {
    const { service, prisma } = setup();
    prisma.block.count.mockResolvedValue(1);

    await expect(service.sendMessage(ME, REQ, 'hi')).rejects.toMatchObject({ status: 403 });
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('answers 429 at 30 messages in the last minute, counted under a per-sender lock', async () => {
    const { service, prisma } = setup();
    prisma.message.count.mockResolvedValue(30);

    await expect(service.sendMessage(ME, REQ, 'hi')).rejects.toMatchObject({ status: 429 });

    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.message.count.mock.calls[0][0].where).toEqual({ senderId: ME, createdAt: { gte: new Date(NOW.getTime() - 60_000) } });
    expect(prisma.message.create).not.toHaveBeenCalled();
  });

  it('notifies the recipient when they have no unread MESSAGE notification, and emits message and notification', async () => {
    const { service, prisma, chat } = setup();

    const message = await service.sendMessage(ME, REQ, 'hi');

    expect(prisma.message.create.mock.calls[0][0].data).toEqual({ requestId: REQ, senderId: ME, body: 'hi' });
    expect(prisma.notification.findFirst.mock.calls[0][0].where).toEqual({ userId: OTHER, requestId: REQ, type: 'MESSAGE', read: false });
    expect(prisma.notification.create.mock.calls[0][0].data).toEqual({ userId: OTHER, type: 'MESSAGE', requestId: REQ });
    expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'message', { requestId: REQ, message });
    expect(chat.emit).toHaveBeenCalledWith([OTHER], 'notification', { type: 'MESSAGE', requestId: REQ });
    expect(message).toEqual({ id: 'msg-1', senderId: ME, body: 'hi', deleted: false, createdAt: NOW.toISOString() });
  });

  it('makes no second notification while the recipient still has an unread one for this request', async () => {
    const { service, prisma, chat } = setup();
    prisma.notification.findFirst.mockResolvedValue({ id: 'n-1' });

    await service.sendMessage(ME, REQ, 'second');

    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'message', expect.anything());
    expect(chat.emit).not.toHaveBeenCalledWith(expect.anything(), 'notification', expect.anything());
  });
});

describe('RequestsService.listMessages', () => {
  it('answers 403 unless the request is ACCEPTED', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'CANCELLED' }));

    await expect(service.listMessages(ME, REQ, { limit: 50 })).rejects.toMatchObject({ status: 403 });
  });

  it('returns the page oldest first and marks this request\'s MESSAGE notifications read for the reader', async () => {
    const { service, prisma } = setup();
    prisma.message.findMany.mockResolvedValue([
      { id: 'm2', senderId: OTHER, body: 'b', createdAt: new Date('2026-12-12T09:02:00Z') },
      { id: 'm1', senderId: ME, body: 'a', createdAt: new Date('2026-12-12T09:01:00Z') },
    ]);

    const page = await service.listMessages(ME, REQ, { limit: 50 });

    expect(page.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(prisma.message.findMany.mock.calls[0][0]).toMatchObject({
      where: { requestId: REQ },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
    expect(prisma.notification.updateMany.mock.calls[0][0]).toEqual({
      where: { userId: ME, requestId: REQ, type: { in: ['MESSAGE', 'MATCH'] }, read: false },
      data: { read: true },
    });
  });

  it('shows a message of a deleted account with no text and deleted: true', async () => {
    const { service, prisma } = setup();
    prisma.message.findMany.mockResolvedValue([
      { id: 'm1', senderId: OTHER, body: '', deletedAt: new Date('2026-12-12T09:03:00Z'), createdAt: new Date('2026-12-12T09:01:00Z') },
    ]);

    await expect(service.listMessages(ME, REQ, { limit: 50 })).resolves.toEqual([
      { id: 'm1', senderId: OTHER, body: null, deleted: true, createdAt: '2026-12-12T09:01:00.000Z' },
    ]);
  });

  it('pages before a message of this request, and answers 400 for a message id that is not in it', async () => {
    const { service, prisma } = setup();
    const cursor = { id: 'm9', createdAt: new Date('2026-12-12T09:05:00Z') };
    prisma.message.findFirst.mockResolvedValue(cursor);

    await service.listMessages(ME, REQ, { before: 'm9', limit: 20 });

    expect(prisma.message.findFirst.mock.calls[0][0].where).toEqual({ id: 'm9', requestId: REQ });
    expect(prisma.message.findMany.mock.calls[0][0].where).toEqual({
      requestId: REQ,
      OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: 'm9' } }],
    });

    prisma.message.findFirst.mockResolvedValue(null);
    await expect(service.listMessages(ME, REQ, { before: 'other-request-msg', limit: 20 })).rejects.toMatchObject({ status: 400 });
  });
});

describe('RequestsService.sharePhone', () => {
  it('sets the flag of the caller\'s own side only, while the request is ACCEPTED', async () => {
    const { service, prisma, chat } = setup();

    await service.sharePhone(ME, REQ, true);
    await service.sharePhone(OTHER, REQ, false);

    expect(prisma.request.updateMany.mock.calls[0][0]).toEqual({ where: { id: REQ, status: 'ACCEPTED' }, data: { phoneSharedByFrom: true } });
    // Both sides' screens refresh when sharing changes.
    expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'request-updated', { requestId: REQ, status: 'ACCEPTED' });
    expect(prisma.request.updateMany.mock.calls[1][0]).toEqual({ where: { id: REQ, status: 'ACCEPTED' }, data: { phoneSharedByTo: false } });
  });

  it('answers 403 when the request is not ACCEPTED, and 404 for a non-participant', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING' }));
    prisma.request.updateMany.mockResolvedValue({ count: 0 }); // the write is conditional on ACCEPTED
    await expect(service.sharePhone(ME, REQ, true)).rejects.toMatchObject({ status: 403 });

    prisma.request.findFirst.mockResolvedValue(null);
    await expect(service.sharePhone('stranger', REQ, true)).rejects.toMatchObject({ status: 404 });
  });
});
