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
    dateFlex: 'ANYTIME',
    includeNearby: false,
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
      // The unread lookup answers first, then the "any recent notification" lookup.
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    block: { count: jest.fn().mockResolvedValue(0) },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([]),
    locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn(async (key: string | null) => (key ? 'https://photo' : null)) };
  const chat = { emit: jest.fn(), emitCancelled: jest.fn() };
  const demoReply = { reply: jest.fn().mockResolvedValue(undefined) };
  const push = { notify: jest.fn() };
  const reviews = {
    sweepPrompts: jest.fn().mockResolvedValue(undefined),
    ratingsFor: jest.fn().mockResolvedValue(new Map()),
    statesFor: jest.fn().mockImplementation((_userId: string, rows: { id: string }[]) => Promise.resolve(new Map(rows.map((row) => [row.id, { canReview: false, myReviewStars: null }])))),
  };
  const service = new RequestsService(prisma as never, storage as never, chat as never, demoReply as never, push as never, reviews as never);
  return { prisma, storage, chat, demoReply, push, reviews, service };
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

  it('ends the live location shared in the match, in the same transaction as the cancel, and not when the cancel loses a race', async () => {
    const { service, prisma } = setup();

    await service.cancel(ME, REQ);

    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ audience: 'MATCH', requestId: REQ });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);

    const lost = setup();
    lost.prisma.request.updateMany.mockResolvedValue({ count: 0 });
    await expect(lost.service.cancel(ME, REQ)).rejects.toMatchObject({ status: 409 });
    expect(lost.prisma.locationShare.findMany).not.toHaveBeenCalled();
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

describe('RequestsService.get: Instagram visibility', () => {
  const withHandles = (status: string) =>
    requestRow({ status, fromUser: userRow(ME, { instagram: 'me.travels' }), toUser: userRow(OTHER, { instagram: 'other.travels' }) });

  it('shows each side the other handle for an ACCEPTED match, without anyone switching it on', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(withHandles('ACCEPTED'));

    expect(await service.get(ME, REQ)).toMatchObject({ otherInstagram: 'other.travels' });
    expect(await service.get(OTHER, REQ)).toMatchObject({ otherInstagram: 'me.travels' });
  });

  it.each(['CANCELLED', 'PENDING', 'DECLINED'])('shows nothing for a %s request', async (status) => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(withHandles(status));

    expect(await service.get(ME, REQ)).toMatchObject({ otherInstagram: null });
  });

  it('shows null when the other person has no handle, and never my own handle', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ fromUser: userRow(ME, { instagram: 'me.travels' }), toUser: userRow(OTHER, { instagram: null }) }));

    const view = await service.get(ME, REQ);

    expect(view).toMatchObject({ otherInstagram: null });
    expect(JSON.stringify(view)).not.toContain('me.travels');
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

    expect(view.otherUser).toEqual({ id: OTHER, name: null, age: null, gender: null, photoUrl: null, verified: false, isDemo: false, rating: null });
    expect(view.unreadCount).toBe(1);
    expect(view.trip).toEqual({
      id: TRIP,
      sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
      destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
      dateFrom: '2026-12-20',
      dateTo: '2026-12-25',
      dateFlex: 'ANYTIME',
      includeNearby: false,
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

describe('RequestsService: review fields', () => {
  it('get shows the other person\'s rating and whether I can rate them, and asks once for each', async () => {
    const { service, prisma, reviews } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow());
    reviews.ratingsFor.mockResolvedValue(new Map([[OTHER, { average: 4.6, count: 7 }]]));
    reviews.statesFor.mockResolvedValue(new Map([[REQ, { canReview: true, myReviewStars: null }]]));

    const view = await service.get(ME, REQ);

    expect(view.otherUser.rating).toEqual({ average: 4.6, count: 7 });
    expect(view).toMatchObject({ canReview: true, myReviewStars: null });
    expect(reviews.ratingsFor).toHaveBeenCalledTimes(1);
    expect(reviews.ratingsFor).toHaveBeenCalledWith([OTHER]);
    expect(reviews.statesFor).toHaveBeenCalledTimes(1);
    expect(reviews.statesFor.mock.calls[0][0]).toBe(ME);
    expect(reviews.statesFor.mock.calls[0][1]).toHaveLength(1);
  });

  it('get gives rating null below the threshold and my stars after I rated', async () => {
    const { service, reviews } = setup();
    reviews.statesFor.mockResolvedValue(new Map([[REQ, { canReview: false, myReviewStars: 4 }]]));

    const view = await service.get(ME, REQ);

    expect(view.otherUser.rating).toBeNull();
    expect(view).toMatchObject({ canReview: false, myReviewStars: 4 });
  });

  it('a hidden request (block) never asks for ratings', async () => {
    const { service, prisma, reviews } = setup();
    prisma.block.count.mockResolvedValue(1);
    await expect(service.get(ME, REQ)).rejects.toMatchObject({ status: 404 });
    expect(reviews.ratingsFor).not.toHaveBeenCalled();
    expect(reviews.statesFor).not.toHaveBeenCalled();
  });
});

describe('RequestsService.get: isDemo', () => {
  it('flags a +915 other user as a demo and never sends the phone', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ toUser: userRow(OTHER, { phone: '+915000000001' }) }));
    const view = await service.get(ME, REQ);
    expect(view.otherUser.isDemo).toBe(true);
    expect(JSON.stringify(view)).not.toContain('+915');
  });

  it('is false for a real user', async () => {
    const { service } = setup();
    expect((await service.get(ME, REQ)).otherUser.isDemo).toBe(false);
  });
});

describe('RequestsService.list', () => {
  type Row = ReturnType<typeof requestRow>;
  const rawMessage = (overrides = {}) => ({ id: 'm1', requestId: REQ, senderId: OTHER, body: 'see you there', createdAt: NOW, deletedAt: null, ...overrides });
  // The first findMany asks for ids only, the second loads the chosen rows (in database order, so the service must reorder them).
  // The first $queryRaw is the latest message time per match, the second the newest message of the ACCEPTED ones.
  const given = (prisma: ReturnType<typeof setup>['prisma'], rows: Row[], raw: { activity?: { requestId: string; at: Date }[]; last?: unknown[] } = {}) => {
    prisma.request.findMany.mockImplementation(({ select, where }) =>
      Promise.resolve(select ? rows.map(({ id, createdAt }) => ({ id, createdAt })) : rows.filter((row) => where.id.in.includes(row.id))),
    );
    prisma.$queryRaw.mockResolvedValueOnce(raw.activity ?? []).mockResolvedValueOnce(raw.last ?? []);
  };
  const created = (id: string, iso: string, overrides = {}) => requestRow({ id, createdAt: new Date(iso), ...overrides });

  it('starts the review prompt sweep once the list is ready, without waiting for it', async () => {
    const { service, prisma, reviews } = setup();
    given(prisma, [requestRow()]);
    reviews.sweepPrompts.mockReturnValue(new Promise(() => undefined));

    const items = await service.list(ME);

    expect(items).toHaveLength(1);
    expect(reviews.sweepPrompts).toHaveBeenCalledTimes(1);
  });

  it('starts the sweep even when I have no matches', async () => {
    const { service, prisma, reviews } = setup();
    prisma.request.findMany.mockResolvedValue([]);
    await expect(service.list(ME)).resolves.toEqual([]);
    expect(reviews.sweepPrompts).toHaveBeenCalledTimes(1);
  });

  it('finds my matches from either side, leaving out pairs that blocked each other, and loads the chosen rows with their details', async () => {
    const { service, prisma } = setup();
    given(prisma, [requestRow()]);

    await service.list(ME);

    const [idQuery, rowQuery] = prisma.request.findMany.mock.calls.map((call) => call[0]);
    const notBlocked = { blocksMade: { none: { blockedId: ME } }, blocksReceived: { none: { blockerId: ME } } };
    expect(idQuery.where).toEqual({ OR: [{ toUserId: ME, fromUser: notBlocked }, { fromUserId: ME, toUser: notBlocked }] });
    expect(idQuery.select).toEqual({ id: true, createdAt: true });
    expect(idQuery.take).toBeUndefined();
    expect(rowQuery.where).toEqual({ id: { in: [REQ] } });
    expect(rowQuery.include).toBeDefined();
    expect(rowQuery.take).toBeUndefined();
  });

  it('adds rating, canReview and myReviewStars to every item with one batched lookup each', async () => {
    const { service, prisma, reviews } = setup();
    given(prisma, [created('a', '2026-12-12T08:00:00Z'), created('b', '2026-12-12T07:00:00Z', { fromUserId: 'user-x', fromUser: userRow('user-x'), toUserId: ME, toUser: userRow(ME) })]);
    reviews.ratingsFor.mockResolvedValue(new Map([[OTHER, { average: 4, count: 3 }]]));
    reviews.statesFor.mockResolvedValue(
      new Map([
        ['a', { canReview: true, myReviewStars: null }],
        ['b', { canReview: false, myReviewStars: 2 }],
      ]),
    );

    const items = await service.list(ME);

    expect(items.map((item) => [item.id, item.otherUser.rating, item.canReview, item.myReviewStars])).toEqual([
      ['a', { average: 4, count: 3 }, true, null],
      ['b', null, false, 2],
    ]);
    expect(reviews.ratingsFor).toHaveBeenCalledTimes(1);
    expect(reviews.ratingsFor.mock.calls[0][0].sort()).toEqual([OTHER, 'user-x'].sort());
    expect(reviews.statesFor).toHaveBeenCalledTimes(1);
  });

  it('asks for no ratings when there are no matches', async () => {
    const { service, prisma, reviews } = setup();
    prisma.request.findMany.mockResolvedValue([]);
    expect(await service.list(ME)).toEqual([]);
    expect(reviews.ratingsFor).not.toHaveBeenCalled();
  });

  it('sorts by the latest message time, else the match time, then by id descending', async () => {
    const { service, prisma } = setup();
    given(
      prisma,
      [created('a', '2026-12-12T09:00:00Z'), created('b', '2026-12-12T10:00:00Z'), created('c', '2026-12-12T08:00:00Z'), created('d', '2026-12-12T07:00:00Z'), created('e', '2026-12-12T07:00:00Z')],
      { activity: [{ requestId: 'c', at: new Date('2026-12-12T11:00:00Z') }, { requestId: 'a', at: new Date('2026-12-12T07:30:00Z') }] },
    );

    const items = await service.list(ME);

    // c: message 11:00. b: match 10:00. a: message 07:30. e and d tie at 07:00, so the higher id comes first.
    expect(items.map((item) => item.id)).toEqual(['c', 'b', 'a', 'e', 'd']);
  });

  it('sorts before it takes 100, so a match with a new message beyond position 100 is kept', async () => {
    const { service, prisma } = setup();
    // 101 matches, 'r0' is the oldest by match time but has the newest message.
    const rows = Array.from({ length: 101 }, (_, i) => created(`r${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()));
    given(prisma, rows, { activity: [{ requestId: 'r0', at: new Date('2026-12-12T00:00:00Z') }] });

    const items = await service.list(ME);

    expect(items).toHaveLength(100);
    expect(items[0].id).toBe('r0');
    expect(items.map((item) => item.id)).not.toContain('r1');
  });

  it('asks for message times and the newest messages only for the ids it needs, and nothing when there are no matches', async () => {
    const { service, prisma } = setup();
    given(prisma, []);

    expect(await service.list(ME)).toEqual([]);

    expect(prisma.request.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  describe('lastMessage', () => {
    it('gives ACCEPTED matches the newest message in the message shape, and only ACCEPTED ids go to the query', async () => {
      const { service, prisma } = setup();
      given(prisma, [requestRow({ id: 'a1' }), requestRow({ id: 'c1', status: 'CANCELLED' }), requestRow({ id: 'a2' })], { last: [rawMessage({ id: 'm1', requestId: 'a1' })] });

      const items = await service.list(ME);

      expect((prisma.$queryRaw.mock.calls[0][1] as string[]).sort()).toEqual(['a1', 'a2', 'c1']);
      expect((prisma.$queryRaw.mock.calls[1][1] as string[]).sort()).toEqual(['a1', 'a2']);
      const byId = Object.fromEntries(items.map((item) => [item.id, item.lastMessage]));
      expect(byId).toEqual({
        a1: { id: 'm1', senderId: OTHER, body: 'see you there', deleted: false, createdAt: NOW.toISOString() },
        c1: null,
        a2: null,
      });
    });

    it('hides the text of a deleted message', async () => {
      const { service, prisma } = setup();
      given(prisma, [requestRow()], { last: [rawMessage({ requestId: REQ, deletedAt: NOW })] });

      const [item] = await service.list(ME);

      expect(item.lastMessage).toMatchObject({ body: null, deleted: true });
    });

    it('does not ask for the newest messages when nothing is ACCEPTED', async () => {
      const { service, prisma } = setup();
      given(prisma, [requestRow({ status: 'CANCELLED' })]);

      const [item] = await service.list(ME);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1); // only the message times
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

  it('a demo recipient (+915 phone): the reply is handed to DemoReplyService after the commit, and the message is returned', async () => {
    const { service, prisma, chat, demoReply } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ toUser: userRow(OTHER, { phone: '+915000000001' }) }));
    demoReply.reply.mockImplementation(async () => {
      // The user's own message is already emitted when the reply work starts.
      expect(chat.emit).toHaveBeenCalledWith([ME, OTHER], 'message', expect.anything());
    });

    const message = await service.sendMessage(ME, REQ, 'hi');

    expect(demoReply.reply).toHaveBeenCalledTimes(1);
    expect(demoReply.reply).toHaveBeenCalledWith({ requestId: REQ, realUserId: ME, demoUserId: OTHER, destCity: 'Manali' });
    expect(prisma.message.create).toHaveBeenCalledTimes(1);
    expect(message).toMatchObject({ senderId: ME, body: 'hi' });
  });

  it('a demo reply that never settles does not delay the send', async () => {
    const { service, prisma, demoReply } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ toUser: userRow(OTHER, { phone: '+915000000001' }) }));
    demoReply.reply.mockReturnValue(new Promise(() => undefined)); // never settles: the send must not wait for it

    await expect(service.sendMessage(ME, REQ, 'hi')).resolves.toMatchObject({ body: 'hi' });
  });

  it('a demo reply that rejects does not fail the send', async () => {
    const { service, prisma, demoReply } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ toUser: userRow(OTHER, { phone: '+915000000001' }) }));
    demoReply.reply.mockRejectedValue(new Error('boom'));

    await expect(service.sendMessage(ME, REQ, 'hi')).resolves.toMatchObject({ body: 'hi' });
    await new Promise((resolve) => setImmediate(resolve));
  });

  it('a real recipient gets no automatic reply', async () => {
    const { service, prisma, demoReply } = setup();

    await service.sendMessage(ME, REQ, 'hi');

    expect(prisma.message.create).toHaveBeenCalledTimes(1);
    expect(demoReply.reply).not.toHaveBeenCalled();
  });
});

describe('RequestsService.sendMessage: push', () => {
  const FIVE_MINUTES = 5 * 60_000;

  it('pushes the recipient the sender\'s first name only, never the message text', async () => {
    const { service, push } = setup();

    await service.sendMessage(ME, REQ, 'my secret text');

    expect(push.notify).toHaveBeenCalledTimes(1);
    expect(push.notify).toHaveBeenCalledWith([OTHER], { title: 'New message', body: `Name sent you a message`, url: `chat/${REQ}`, tag: `chat-${REQ}` });
    expect(JSON.stringify(push.notify.mock.calls)).not.toContain('my secret text');
  });

  it('uses only the first word of the name, and "A traveller" when there is no name', async () => {
    const first = setup();
    first.prisma.request.findFirst.mockResolvedValue(requestRow({ fromUser: userRow(ME, { name: 'Asha Rao' }) }));
    await first.service.sendMessage(ME, REQ, 'hi');
    expect(first.push.notify.mock.calls[0][1].body).toBe('Asha sent you a message');

    const nameless = setup();
    nameless.prisma.request.findFirst.mockResolvedValue(requestRow({ fromUser: userRow(ME, { name: null }) }));
    await nameless.service.sendMessage(ME, REQ, 'hi');
    expect(nameless.push.notify.mock.calls[0][1].body).toBe('A traveller sent you a message');
  });

  it('looks for any MESSAGE notification of the recipient for this request in the last 5 minutes, read or not', async () => {
    const { service, prisma } = setup();

    await service.sendMessage(ME, REQ, 'hi');

    expect(prisma.notification.findFirst.mock.calls[1][0].where).toEqual({
      userId: OTHER,
      requestId: REQ,
      type: 'MESSAGE',
      createdAt: { gte: new Date(NOW.getTime() - FIVE_MINUTES) },
    });
  });

  it('sends no push while the recipient has an unread notification', async () => {
    const { service, prisma, push } = setup();
    prisma.notification.findFirst.mockResolvedValueOnce({ id: 'n-1' });

    await service.sendMessage(ME, REQ, 'hi');

    expect(push.notify).not.toHaveBeenCalled();
  });

  it('sends no push when a notification was made in the last 5 minutes, even if it was read since', async () => {
    const { service, prisma, push } = setup();
    prisma.notification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'n-read' });

    await service.sendMessage(ME, REQ, 'hi');

    expect(push.notify).not.toHaveBeenCalled();
  });

  it('the quiet window holds back only the push: the in-app notification follows the unread-stretch rule as before', async () => {
    const { service, prisma, push } = setup();
    prisma.notification.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'n-read' });

    await service.sendMessage(ME, REQ, 'hi');

    expect(push.notify).not.toHaveBeenCalled();
    expect(prisma.notification.create).toHaveBeenCalledTimes(1);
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
