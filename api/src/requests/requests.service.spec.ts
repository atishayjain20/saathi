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
  message: 'Hi',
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
      create: jest.fn().mockResolvedValue(requestRow({ status: 'PENDING' })),
      count: jest.fn().mockResolvedValue(0),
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

describe('RequestsService.create', () => {
  it('answers 403 "Verify your ID before sending requests" (no code) for a sender who is not APPROVED', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(senderRow({ verificationStatus: 'PENDING' }));

    const error = await service.create(ME, TRIP, {}).catch((e) => e);

    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toMatchObject({ message: 'Verify your ID before sending requests' });
    expect(error.getResponse().code).toBeUndefined();
    expect(prisma.request.create).not.toHaveBeenCalled();
  });

  it('only finds trips the search rule would show: the trip must accept the sender gender, and the owner must be visible', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(null);

    await service.create(ME, TRIP, {});

    const where = prisma.trip.findFirst.mock.calls[0][0].where;
    // A man: trips for ANY or MEN, never WOMEN. Taken from the same list the search uses.
    expect(where.OR[1].lookingFor).toEqual({ in: ['ANY', 'MEN'] });
    expect(where.OR[1].owner).toMatchObject({
      bannedAt: null,
      deletedAt: null,
      blocksMade: { none: { blockedId: ME } },
      blocksReceived: { none: { blockerId: ME } },
    });
  });

  it('answers 404, not 400 or 403, when the trip is hidden from the sender (women-only trip, block, banned owner)', async () => {
    const { service, prisma } = setup();
    prisma.trip.findFirst.mockResolvedValue(null);

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 404 });
    expect(prisma.request.create).not.toHaveBeenCalled();
  });

  it('answers 404 for a sender with no gender, who matches nothing', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(senderRow({ gender: null }));

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 404 });
  });

  it('answers 400 for the sender\'s own trip', async () => {
    const { service, prisma } = setup();
    prisma.trip.findFirst.mockResolvedValue(tripRow({ ownerId: ME }));

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    ['closed', { status: 'CLOSED' }],
    ['expired', { dateTo: new Date('2026-12-11T00:00:00Z') }],
  ])('answers 400 for a %s trip', async (_label, overrides) => {
    const { service, prisma } = setup();
    prisma.trip.findFirst.mockResolvedValue(tripRow(overrides));

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 400 });
  });

  it('answers 409 when the sender already has a PENDING or ACCEPTED request on the trip', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue({ id: 'old' });

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 409 });

    expect(prisma.request.findFirst.mock.calls[0][0].where).toEqual({
      tripId: TRIP,
      fromUserId: ME,
      status: { in: ['PENDING', 'ACCEPTED'] },
    });
  });

  it('answers 409 "You can request again after <date>" within 7 days of a decline on the same trip', async () => {
    const { service, prisma } = setup();
    // First look-up: no PENDING/ACCEPTED request. Second: the trip owner declined on 2026-12-10, 13:30 India time.
    prisma.request.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ updatedAt: new Date('2026-12-10T08:00:00Z') });

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 409, message: 'You can request again after 2026-12-17' });

    expect(prisma.request.findFirst.mock.calls[1][0]).toMatchObject({
      where: { tripId: TRIP, fromUserId: ME, status: 'DECLINED', updatedAt: { gt: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000) } },
      orderBy: { updatedAt: 'desc' },
    });
    expect(prisma.request.create).not.toHaveBeenCalled();
  });

  it('answers 429 after 20 requests sent today (Indian day), counted under a per-sender lock', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    prisma.request.count.mockResolvedValue(20);

    await expect(service.create(ME, TRIP, {})).rejects.toMatchObject({ status: 429 });

    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.request.count.mock.calls[0][0].where).toEqual({
      fromUserId: ME,
      createdAt: { gte: new Date('2026-12-11T18:30:00.000Z') }, // midnight in India
    });
    expect(prisma.request.create).not.toHaveBeenCalled();
  });

  it('creates the request and a REQUEST_RECEIVED notification for the owner, then tells the owner live', async () => {
    const { service, prisma, chat } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    prisma.request.count.mockResolvedValue(19);

    await service.create(ME, TRIP, { message: '  Hello  ' });

    expect(prisma.request.create.mock.calls[0][0].data).toEqual({ tripId: TRIP, fromUserId: ME, toUserId: OTHER, message: 'Hello' });
    expect(prisma.notification.create.mock.calls[0][0].data).toEqual({ userId: OTHER, type: 'REQUEST_RECEIVED', requestId: REQ });
    expect(chat.emit).toHaveBeenCalledWith([OTHER], 'notification', { type: 'REQUEST_RECEIVED', requestId: REQ });
  });
});

describe('RequestsService transitions', () => {
  it('accept: the owner moves PENDING to ACCEPTED with a conditional write, notifies the sender, and emits request-updated to both', async () => {
    const { service, prisma, chat } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING' }));
    prisma.user.findUnique.mockResolvedValue(senderRow({ id: OTHER }));

    await service.accept(OTHER, REQ);

    expect(prisma.request.updateMany.mock.calls[0][0]).toEqual({ where: { id: REQ, status: 'PENDING' }, data: { status: 'ACCEPTED' } });
    expect(prisma.notification.create.mock.calls[0][0].data).toEqual({ userId: ME, type: 'REQUEST_ACCEPTED', requestId: REQ });
    expect(chat.emit).toHaveBeenCalledWith([ME], 'notification', { type: 'REQUEST_ACCEPTED', requestId: REQ });
    expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'request-updated', { requestId: REQ, status: 'ACCEPTED' });
  });

  it.each([
    ['the sender was deleted', { fromUser: userRow(ME, { deletedAt: new Date() }) }, 0],
    ['the sender was banned', { fromUser: userRow(ME, { bannedAt: new Date() }) }, 0],
    ['either side blocked the other', {}, 1],
  ])('accept: answers 409 "This request is no longer available" when %s', async (_label, overrides, blocks) => {
    const { service, prisma, chat } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING', ...overrides }));
    prisma.user.findUnique.mockResolvedValue(senderRow({ id: OTHER }));
    prisma.block.count.mockResolvedValue(blocks);

    await expect(service.accept(OTHER, REQ)).rejects.toMatchObject({ status: 409, message: 'This request is no longer available' });

    expect(prisma.request.updateMany).not.toHaveBeenCalled();
    expect(chat.emit).not.toHaveBeenCalled();
  });

  it('accept: 404 for a stranger, 403 for the sender, 403 "Verify your ID before accepting" for an unverified owner', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    await expect(service.accept('stranger', REQ)).rejects.toMatchObject({ status: 404 });

    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING' }));
    await expect(service.accept(ME, REQ)).rejects.toMatchObject({ status: 403 });

    prisma.user.findUnique.mockResolvedValue(senderRow({ id: OTHER, verificationStatus: 'NONE' }));
    await expect(service.accept(OTHER, REQ)).rejects.toMatchObject({ status: 403, message: 'Verify your ID before accepting' });
    expect(prisma.request.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['accept', OTHER],
    ['decline', OTHER],
    ['cancel', ME],
  ] as const)('%s: answers 409 and notifies nobody when the status already changed (0 rows updated)', async (action, actor) => {
    const { service, prisma, chat } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING' }));
    prisma.user.findUnique.mockResolvedValue(senderRow({ id: OTHER }));
    prisma.request.updateMany.mockResolvedValue({ count: 0 });

    await expect(service[action](actor, REQ)).rejects.toMatchObject({ status: 409 });

    expect(prisma.notification.create).not.toHaveBeenCalled();
    expect(chat.emit).not.toHaveBeenCalled();
  });

  it('decline: owner only (403 for the sender), PENDING to DECLINED', async () => {
    const { service, prisma, chat } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'PENDING' }));
    await expect(service.decline(ME, REQ)).rejects.toMatchObject({ status: 403 });

    await service.decline(OTHER, REQ);

    expect(prisma.request.updateMany.mock.calls[0][0]).toEqual({ where: { id: REQ, status: 'PENDING' }, data: { status: 'DECLINED' } });
    expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'request-updated', { requestId: REQ, status: 'DECLINED' });
  });

  it('cancel: sender only (403 for the owner), from PENDING or ACCEPTED', async () => {
    const { service, prisma } = setup();
    await expect(service.cancel(OTHER, REQ)).rejects.toMatchObject({ status: 403 });

    await service.cancel(ME, REQ);

    expect(prisma.request.updateMany.mock.calls[0][0]).toEqual({
      where: { id: REQ, status: { in: ['PENDING', 'ACCEPTED'] } },
      data: { status: 'CANCELLED' },
    });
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
  it('lists newest first, 100 at most, leaving out pairs that blocked each other', async () => {
    const { service, prisma } = setup();

    await service.list(ME, 'outgoing');
    await service.list(ME, 'incoming');

    const [outgoing, incoming] = prisma.request.findMany.mock.calls.map((c) => c[0]);
    expect(outgoing.where).toEqual({
      fromUserId: ME,
      toUser: { blocksMade: { none: { blockedId: ME } }, blocksReceived: { none: { blockerId: ME } } },
    });
    expect(incoming.where).toEqual({
      toUserId: ME,
      fromUser: { blocksMade: { none: { blockedId: ME } }, blocksReceived: { none: { blockerId: ME } } },
    });
    expect(outgoing.orderBy).toEqual({ createdAt: 'desc' });
    expect(outgoing.take).toBe(100);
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
      where: { userId: ME, requestId: REQ, type: 'MESSAGE', read: false },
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
