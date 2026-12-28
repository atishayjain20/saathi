import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { TripsService } from './trips.service';

const USER_ID = 'user-1';
// 2026-12-12 15:30 in India.
const NOW = new Date('2026-12-12T10:00:00Z');

const completeUser = (overrides = {}) => ({
  id: USER_ID,
  name: 'Asha',
  dob: new Date('1995-01-01'),
  gender: 'FEMALE',
  homeCityId: 1,
  photoKey: 'photos/x',
  languages: ['English'],
  ...overrides,
});

const dto = (overrides = {}) => ({
  sourceCityId: 1,
  destCityId: 2,
  dateFrom: '2026-12-20',
  dateTo: '2026-12-25',
  mode: 'BUS' as const,
  lookingFor: 'ANY' as const,
  ...overrides,
});

function setup(user = completeUser() as object | null) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    city: { count: jest.fn().mockResolvedValue(2) },
    trip: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({
          id: 'trip-1',
          ...data,
          status: 'OPEN',
          createdAt: NOW,
          sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
          destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
        }),
      ),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn().mockResolvedValue('https://photo') };
  const reviews = { ratingsFor: jest.fn().mockResolvedValue(new Map()) };
  return { prisma, storage, reviews, service: new TripsService(prisma as never, storage as never, { emit: jest.fn() } as never, { notify: jest.fn() } as never, reviews as never) };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'queueMicrotask'] });
});
afterEach(() => jest.useRealTimers());

describe('TripsService.create', () => {
  it('creates an OPEN trip and returns it with city objects and ISO dates', async () => {
    const { service, prisma } = setup();

    const trip = await service.create(USER_ID, dto({ note: '  Window seat please  ' }));

    expect(trip).toMatchObject({
      id: 'trip-1',
      sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
      destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
      dateFrom: '2026-12-20',
      dateTo: '2026-12-25',
      mode: 'BUS',
      lookingFor: 'ANY',
      note: 'Window seat please',
      status: 'OPEN',
    });
    expect(prisma.trip.create.mock.calls[0][0].data).toMatchObject({ ownerId: USER_ID, note: 'Window seat please' });
  });

  it('stores an empty note as null', async () => {
    const { service, prisma } = setup();
    await service.create(USER_ID, dto({ note: '   ' }));
    expect(prisma.trip.create.mock.calls[0][0].data.note).toBeNull();
  });

  it('answers 403 when the profile is not complete (verification is not needed)', async () => {
    const { service, prisma } = setup(completeUser({ photoKey: null }));
    await expect(service.create(USER_ID, dto())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.trip.create).not.toHaveBeenCalled();
  });

  it('answers 400 when source and destination are the same city', async () => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ destCityId: 1 }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 400 for a city that does not exist', async () => {
    const { service, prisma } = setup();
    prisma.city.count.mockResolvedValue(1);
    await expect(service.create(USER_ID, dto())).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a start date of today in India and rejects yesterday', async () => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-12', dateTo: '2026-12-12' }))).resolves.toBeDefined();
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-11', dateTo: '2026-12-12' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('judges "today" by the Indian date: at 00:30 IST on 13 December, 12 December is already in the past', async () => {
    jest.setSystemTime(new Date('2026-12-12T19:00:00Z'));
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-12', dateTo: '2026-12-13' }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-13', dateTo: '2026-12-13' }))).resolves.toBeDefined();
  });

  it('rejects dateTo before dateFrom', async () => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-20', dateTo: '2026-12-19' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows a span of 30 days and rejects 31', async () => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-20', dateTo: '2027-01-19' }))).resolves.toBeDefined();
    await expect(service.create(USER_ID, dto({ dateFrom: '2026-12-20', dateTo: '2027-01-20' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows a start date 365 days ahead and rejects 366', async () => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFrom: '2027-12-12', dateTo: '2027-12-12' }))).resolves.toBeDefined();
    await expect(service.create(USER_ID, dto({ dateFrom: '2027-12-13', dateTo: '2027-12-13' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers 409 when the user already has 10 open trips, counting only trips that have not ended', async () => {
    const { service, prisma } = setup();
    prisma.trip.count.mockResolvedValue(10);

    await expect(service.create(USER_ID, dto())).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.trip.count.mock.calls[0][0].where).toMatchObject({
      ownerId: USER_ID,
      status: 'OPEN',
      dateTo: { gte: new Date('2026-12-12T00:00:00Z') },
    });
    prisma.trip.count.mockResolvedValue(9);
    await expect(service.create(USER_ID, dto())).resolves.toBeDefined();
  });

  it('counts and creates under a per-user lock so parallel posts cannot pass the limit', async () => {
    const { service, prisma } = setup();
    await service.create(USER_ID, dto());
    const order = (fn: jest.Mock) => fn.mock.invocationCallOrder[0];
    expect(order(prisma.$executeRaw)).toBeLessThan(order(prisma.trip.count));
    expect(order(prisma.trip.count)).toBeLessThan(order(prisma.trip.create));
  });
});

describe('TripsService.close', () => {
  it('closes only the owner\'s trip and answers 404 for anyone else\'s', async () => {
    const { service, prisma } = setup();
    Object.assign(prisma.trip, { updateMany: jest.fn().mockResolvedValue({ count: 0 }) });

    await expect(service.close(USER_ID, 'trip-9')).rejects.toMatchObject({ status: 404 });
    expect((prisma.trip as unknown as { updateMany: jest.Mock }).updateMany.mock.calls[0][0].where).toEqual({ id: 'trip-9', ownerId: USER_ID });
  });
});

const farTrip = (overrides = {}) => ({
  id: 'trip-m',
  ownerId: USER_ID,
  status: 'OPEN',
  sourceCityId: 1,
  destCityId: 2,
  dateFrom: new Date('2026-12-20T00:00:00Z'),
  dateTo: new Date('2026-12-25T00:00:00Z'),
  lookingFor: 'ANY',
  ...overrides,
});

const targetRow = (overrides = {}) => ({
  id: 'trip-t',
  ownerId: 'owner-1',
  dateFrom: new Date('2026-12-21T00:00:00Z'),
  dateTo: new Date('2026-12-23T00:00:00Z'),
  mode: 'BUS',
  lookingFor: 'ANY',
  note: null,
  sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
  owner: {
    id: 'owner-1',
    phone: '+919999999999',
    name: 'Meera',
    bio: 'Hello',
    dob: new Date('1990-06-15T00:00:00Z'),
    gender: 'FEMALE',
    verificationStatus: 'APPROVED',
    homeCity: { id: 3, name: 'Delhi', state: 'Delhi' },
    languages: ['Hindi'],
    photoKey: 'photos/o',
    photoEtag: '"e"',
  },
  ...overrides,
});

// A prisma mock with the swipe tables; trip.findFirst answers "my trip" first, then the target (inside the transaction).
function swipeSetup(opts: { me?: object; myTrip?: object | null; target?: object | null; reverse?: object | null; created?: number; likesToday?: number } = {}) {
  const base = setup(opts.me ?? completeUser({ verificationStatus: 'APPROVED' }));
  const findFirst = jest
    .fn()
    .mockResolvedValueOnce(opts.myTrip === undefined ? farTrip() : opts.myTrip)
    .mockResolvedValue(opts.target === undefined ? targetRow() : opts.target);
  const prisma = Object.assign(base.prisma, {
    trip: Object.assign(base.prisma.trip, { findFirst }),
    swipe: {
      count: jest.fn().mockResolvedValue(opts.likesToday ?? 0),
      createMany: jest.fn().mockResolvedValue({ count: opts.created ?? 1 }),
      findUnique: jest.fn().mockResolvedValue(opts.reverse === undefined ? null : opts.reverse),
      findFirst: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    request: { create: jest.fn().mockResolvedValue({ id: 'req-1' }) },
    notification: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
  });
  const realtime = { emit: jest.fn() };
  const push = { notify: jest.fn() };
  const service = new TripsService(prisma as never, base.storage as never, realtime as never, push as never, base.reviews as never);
  return { service, prisma, realtime, push, storage: base.storage, reviews: base.reviews };
}
const swipeDto = (overrides = {}) => ({ targetTripId: 'trip-t', action: 'LIKE' as const, ...overrides });

describe('TripsService.deck', () => {
  it('answers 403 without a complete profile and 404 for a trip that is not mine', async () => {
    const incomplete = swipeSetup({ me: completeUser({ languages: [] }) });
    await expect(incomplete.service.deck(USER_ID, 'trip-m', {})).rejects.toBeInstanceOf(ForbiddenException);
    const notMine = swipeSetup({ myTrip: null });
    await expect(notMine.service.deck(USER_ID, 'trip-m', {})).rejects.toMatchObject({ status: 404 });
    expect(notMine.prisma.trip.findFirst.mock.calls[0][0].where).toEqual({ id: 'trip-m', ownerId: USER_ID });
  });

  it('answers 400 when my trip is closed or has ended', async () => {
    for (const myTrip of [farTrip({ status: 'CLOSED' }), farTrip({ dateTo: new Date('2026-12-11T00:00:00Z') })]) {
      const { service } = swipeSetup({ myTrip });
      await expect(service.deck(USER_ID, 'trip-m', {})).rejects.toMatchObject({ status: 400, response: { message: 'This trip is no longer open' } });
    }
  });

  it('lists the deck rule, hides trips I already swiped from this trip, pages by cursor and returns 20 with hasMore', async () => {
    const { service, prisma } = swipeSetup();
    prisma.trip.findMany.mockResolvedValue(Array.from({ length: 21 }, (_, i) => targetRow({ id: `t${i}` })));

    const result = await service.deck(USER_ID, 'trip-m', {});

    expect(result.items).toHaveLength(20);
    expect(result.hasMore).toBe(true);
    const args = prisma.trip.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ status: 'OPEN', ownerId: { not: USER_ID }, swipesReceived: { none: { tripId: 'trip-m' } } });
    expect(args.orderBy).toEqual([{ dateFrom: 'asc' }, { id: 'asc' }]);
    expect(args.take).toBe(21);
  });

  it('continues after the cursor trip by (dateFrom, id) and answers 400 for an unknown cursor', async () => {
    const { service, prisma } = swipeSetup();
    prisma.trip.findFirst = jest
      .fn()
      .mockResolvedValueOnce(farTrip())
      .mockResolvedValueOnce({ id: 'cur', dateFrom: new Date('2026-12-21T00:00:00Z') });
    await service.deck(USER_ID, 'trip-m', { after: 'cur' });
    expect(prisma.trip.findMany.mock.calls[0][0].where.AND).toEqual([
      { OR: [{ dateFrom: { gt: new Date('2026-12-21T00:00:00Z') } }, { dateFrom: new Date('2026-12-21T00:00:00Z'), id: { gt: 'cur' } }] },
    ]);

    prisma.trip.findFirst = jest.fn().mockResolvedValueOnce(farTrip()).mockResolvedValueOnce(null);
    await expect(service.deck(USER_ID, 'trip-m', { after: 'nope' })).rejects.toMatchObject({ status: 400, response: { message: 'Unknown trip' } });
  });

  it('shapes each card with the owner summary and bio, and never a phone number or swipe information', async () => {
    const { service, prisma, storage } = swipeSetup();
    prisma.trip.findMany.mockResolvedValue([targetRow()]);

    const result = await service.deck(USER_ID, 'trip-m', {});

    expect(result.hasMore).toBe(false);
    expect(result.items[0]).toEqual({
      id: 'trip-t',
      sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
      destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
      dateFrom: '2026-12-21',
      dateTo: '2026-12-23',
      mode: 'BUS',
      lookingFor: 'ANY',
      note: null,
      owner: {
        id: 'owner-1',
        name: 'Meera',
        age: 36,
        gender: 'FEMALE',
        homeCity: { id: 3, name: 'Delhi', state: 'Delhi' },
        languages: ['Hindi'],
        bio: 'Hello',
        photoUrl: 'https://photo',
        verified: true,
        rating: null,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/phone|\+91|swipe|like/i);
    expect(storage.createViewUrl).toHaveBeenCalledWith('photos/o', '"e"');
  });
});

describe('TripsService.deck: rating', () => {
  it('gives each owner their rating, or null, from one lookup for the whole page', async () => {
    const { service, prisma, reviews } = swipeSetup();
    prisma.trip.findMany.mockResolvedValue([
      targetRow({ id: 't1', ownerId: 'owner-1', owner: { ...targetRow().owner, id: 'owner-1' } }),
      targetRow({ id: 't2', ownerId: 'owner-2', owner: { ...targetRow().owner, id: 'owner-2' } }),
    ]);
    reviews.ratingsFor.mockResolvedValue(new Map([['owner-1', { average: 4.6, count: 7 }]]));

    const result = await service.deck(USER_ID, 'trip-m', {});

    expect(result.items.map((item) => item.owner.rating)).toEqual([{ average: 4.6, count: 7 }, null]);
    expect(reviews.ratingsFor).toHaveBeenCalledTimes(1);
    expect(reviews.ratingsFor).toHaveBeenCalledWith(['owner-1', 'owner-2']);
  });
});

describe('TripsService.swipe', () => {
  it('a PASS from an unverified user is stored without any lock, and never reveals a match', async () => {
    const { service, prisma } = swipeSetup({ me: completeUser({ verificationStatus: 'NONE' }) });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto({ action: 'PASS' }))).resolves.toEqual({ matched: false });
    expect(prisma.swipe.createMany).toHaveBeenCalledWith({ data: [{ tripId: 'trip-m', targetTripId: 'trip-t', action: 'PASS' }], skipDuplicates: true });
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.swipe.findUnique).not.toHaveBeenCalled();
  });

  it('a LIKE from an unverified user is 403 and stores nothing', async () => {
    const { service, prisma } = swipeSetup({ me: completeUser({ verificationStatus: 'PENDING' }) });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({ status: 403, response: { message: 'Verify your ID before liking' } });
    expect(prisma.swipe.createMany).not.toHaveBeenCalled();
  });

  it('answers 403 without a profile, 404 for a trip that is not mine, 400 when my trip is closed', async () => {
    await expect(swipeSetup({ me: completeUser({ languages: [] }) }).service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toBeInstanceOf(ForbiddenException);
    await expect(swipeSetup({ myTrip: null }).service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({ status: 404 });
    await expect(swipeSetup({ myTrip: farTrip({ status: 'CLOSED' }) }).service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({ status: 400 });
  });

  it('takes the user lock, then the pair lock (smaller trip id first), then re-checks the deck rule inside the transaction', async () => {
    const { service, prisma } = swipeSetup();
    await service.swipe(USER_ID, 'trip-m', swipeDto());

    const keys = prisma.$executeRaw.mock.calls.map((call: unknown[]) => call[1]);
    expect(keys).toEqual([`likes:${USER_ID}`, 'pair:trip-m:trip-t']);
    const recheck = prisma.trip.findFirst.mock.calls[1][0];
    expect(recheck.where).toMatchObject({ id: 'trip-t', status: 'OPEN', ownerId: { not: USER_ID }, owner: { bannedAt: null, deletedAt: null } });
    // The re-check is the same deck rule, without the "not swiped yet" filter: the duplicate gets its own 409.
    expect(recheck.where.swipesReceived).toBeUndefined();
  });

  it('answers 404 when the target is outside the deck at match time, and 409 for a second swipe', async () => {
    await expect(swipeSetup({ target: null }).service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({ status: 404, response: { message: 'Trip not found' } });
    await expect(swipeSetup({ created: 0 }).service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({
      status: 409,
      response: { message: 'You already swiped this trip' },
    });
  });

  it('answers 429 for the 21st like of the Indian day, counted from IST midnight over all my trips', async () => {
    const { service, prisma } = swipeSetup({ likesToday: 20 });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({
      status: 429,
      response: 'You have liked too many trips today',
    });
    expect(prisma.swipe.count).toHaveBeenCalledWith({
      where: { action: 'LIKE', trip: { ownerId: USER_ID }, createdAt: { gte: new Date('2026-12-11T18:30:00.000Z') } },
    });
    expect(prisma.swipe.createMany).not.toHaveBeenCalled();
    // 19 likes so far: the 20th passes.
    await expect(swipeSetup({ likesToday: 19 }).service.swipe(USER_ID, 'trip-m', swipeDto())).resolves.toEqual({ matched: false });
  });

  it('a one-sided LIKE looks exactly like a PASS: matched false, no request, no notification', async () => {
    const { service, prisma, realtime } = swipeSetup({ reverse: null });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto())).resolves.toEqual({ matched: false });
    expect(prisma.request.create).not.toHaveBeenCalled();
    expect(realtime.emit).not.toHaveBeenCalled();
  });

  it('a mutual LIKE creates the match on the liked trip, notifies both people, and emits after the commit', async () => {
    const { service, prisma, realtime } = swipeSetup({ reverse: { action: 'LIKE' } });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto())).resolves.toEqual({ matched: true, requestId: 'req-1' });
    expect(prisma.swipe.findUnique).toHaveBeenCalledWith({ where: { tripId_targetTripId: { tripId: 'trip-t', targetTripId: 'trip-m' } } });
    expect(prisma.request.create).toHaveBeenCalledWith({ data: { tripId: 'trip-t', fromUserId: USER_ID, toUserId: 'owner-1', status: 'ACCEPTED' } });
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: [
        { userId: USER_ID, type: 'MATCH', requestId: 'req-1' },
        { userId: 'owner-1', type: 'MATCH', requestId: 'req-1' },
      ],
    });
    expect(realtime.emit).toHaveBeenCalledWith([USER_ID, 'owner-1'], 'notification', { type: 'MATCH', requestId: 'req-1' });
  });

  it('a match pushes only the other person, with the swiper\'s first name and no trip details', async () => {
    const { service, push } = swipeSetup({ me: completeUser({ verificationStatus: 'APPROVED', name: 'Asha Rao' }), reverse: { action: 'LIKE' } });
    await service.swipe(USER_ID, 'trip-m', swipeDto());
    expect(push.notify).toHaveBeenCalledTimes(1);
    expect(push.notify).toHaveBeenCalledWith(['owner-1'], {
      title: 'New match on Saathi',
      body: 'You matched with Asha. Say hello!',
      url: 'chat/req-1',
      tag: 'match-req-1',
    });
  });

  it('no push for a PASS, a one-sided LIKE or a failed swipe', async () => {
    const pass = swipeSetup();
    await pass.service.swipe(USER_ID, 'trip-m', swipeDto({ action: 'PASS' }));
    const oneSided = swipeSetup({ reverse: null });
    await oneSided.service.swipe(USER_ID, 'trip-m', swipeDto());
    const failed = swipeSetup({ created: 0 });
    await failed.service.swipe(USER_ID, 'trip-m', swipeDto()).catch(() => undefined);
    for (const { push } of [pass, oneSided, failed]) expect(push.notify).not.toHaveBeenCalled();
  });

  it('a LIKE on a demo traveller (+915 phone) matches at once, without their like or ID check', async () => {
    const demo = targetRow({ owner: { ...targetRow().owner, phone: '+915000000001', verificationStatus: 'NONE' } });
    const { service, prisma } = swipeSetup({ reverse: null, target: demo });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto())).resolves.toEqual({ matched: true, requestId: 'req-1' });
    expect(prisma.request.create).toHaveBeenCalledWith({ data: { tripId: 'trip-t', fromUserId: USER_ID, toUserId: 'owner-1', status: 'ACCEPTED' } });
  });

  it('no match when the reverse swipe is a PASS or the other owner is not verified (my like stays)', async () => {
    const pass = swipeSetup({ reverse: { action: 'PASS' } });
    await expect(pass.service.swipe(USER_ID, 'trip-m', swipeDto())).resolves.toEqual({ matched: false });
    const unverified = swipeSetup({ reverse: { action: 'LIKE' }, target: targetRow({ owner: { ...targetRow().owner, verificationStatus: 'PENDING' } }) });
    await expect(unverified.service.swipe(USER_ID, 'trip-m', swipeDto())).resolves.toEqual({ matched: false });
    expect(unverified.prisma.request.create).not.toHaveBeenCalled();
  });
});

describe('TripsService.undoPass: rating', () => {
  it('the returned card carries the owner\'s rating', async () => {
    const { service, prisma, reviews } = swipeSetup();
    prisma.swipe.findFirst.mockResolvedValue({ targetTripId: 'trip-t' });
    reviews.ratingsFor.mockResolvedValue(new Map([['owner-1', { average: 3.5, count: 4 }]]));

    const result = await service.undoPass(USER_ID, 'trip-m');

    expect(result.item?.owner.rating).toEqual({ average: 3.5, count: 4 });
    expect(reviews.ratingsFor).toHaveBeenCalledWith(['owner-1']);
  });

  it('asks for no rating when the card is not coming back', async () => {
    const { service, prisma, reviews } = swipeSetup({ target: null });
    prisma.swipe.findFirst.mockResolvedValue({ targetTripId: 'trip-t' });
    expect((await service.undoPass(USER_ID, 'trip-m')).item).toBeNull();
    expect(reviews.ratingsFor).not.toHaveBeenCalled();
  });
});

describe('TripsService.undoPass', () => {
  it('answers 404 for a trip that is not mine and 409 when there is no PASS to undo', async () => {
    const notMine = swipeSetup({ myTrip: null });
    await expect(notMine.service.undoPass(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 404 });
    const none = swipeSetup();
    none.prisma.swipe.findFirst.mockResolvedValue(null);
    await expect(none.service.undoPass(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 409, response: { message: 'Nothing to undo' } });
  });

  it('removes only that PASS, returns the card when it is still in the deck, and answers 409 when a parallel undo took it first', async () => {
    const { service, prisma } = swipeSetup();
    prisma.swipe.findFirst.mockResolvedValue({ targetTripId: 'trip-t' });

    const result = await service.undoPass(USER_ID, 'trip-m');

    expect(prisma.swipe.findFirst.mock.calls[0][0]).toMatchObject({ where: { tripId: 'trip-m', action: 'PASS' }, orderBy: { createdAt: 'desc' } });
    expect(prisma.swipe.deleteMany).toHaveBeenCalledWith({ where: { tripId: 'trip-m', targetTripId: 'trip-t', action: 'PASS' } });
    expect(result.item).toMatchObject({ id: 'trip-t' });

    prisma.trip.findFirst.mockResolvedValueOnce(farTrip());
    prisma.swipe.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.undoPass(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 409 });
  });
});
