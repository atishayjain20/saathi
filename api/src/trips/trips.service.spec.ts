import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { PnrError, PnrTicket } from './pnr/pnr-client';
import { TripsService } from './trips.service';

const USER_ID = 'user-1';
// 2026-12-12 15:30 in India.
const NOW = new Date('2026-12-12T10:00:00Z');

// The cities table as the matching code loads it: coordinates as in the seed list. Jaipur is far from the rest; Kullu and Kasol are near Manali; Shimla is not.
const JAIPUR = { id: 1, name: 'Jaipur', state: 'Rajasthan', lat: 26.9124, lng: 75.7873 };
const MANALI = { id: 2, name: 'Manali', state: 'Himachal Pradesh', lat: 32.2396, lng: 77.1887 };
const KULLU = { id: 6, name: 'Kullu', state: 'Himachal Pradesh', lat: 31.9592, lng: 77.1089 };
const KASOL = { id: 7, name: 'Kasol', state: 'Himachal Pradesh', lat: 32.01, lng: 77.315 };
const SHIMLA = { id: 8, name: 'Shimla', state: 'Himachal Pradesh', lat: 31.1048, lng: 77.1734 };
const CITIES = [JAIPUR, MANALI, KULLU, KASOL, SHIMLA];

const completeUser = (overrides = {}) => ({
  id: USER_ID,
  name: 'Asha',
  dob: new Date('1995-01-01'),
  gender: 'FEMALE',
  homeCityId: 1,
  photoKey: 'photos/x',
  languages: ['English'],
  interests: [],
  travelStyle: null,
  sleepHabit: null,
  smoking: null,
  drinking: null,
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
    city: { count: jest.fn().mockResolvedValue(2), findMany: jest.fn().mockResolvedValue(CITIES) },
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
    locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = { createViewUrl: jest.fn().mockResolvedValue('https://photo') };
  const reviews = { ratingsFor: jest.fn().mockResolvedValue(new Map()) };
  return { prisma, storage, reviews, service: new TripsService(prisma as never, storage as never, { emit: jest.fn() } as never, { notify: jest.fn() } as never, reviews as never, null) };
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

  it('makes a trip without includeNearby an "also nearby" one, in the stored row and in the answer', async () => {
    const { service, prisma } = setup();
    const view = await service.create(USER_ID, dto());
    expect(prisma.trip.create.mock.calls[0][0].data.includeNearby).toBe(true);
    expect(view.includeNearby).toBe(true);
  });

  it.each([true, false])('stores and returns includeNearby %s', async (includeNearby) => {
    const { service, prisma } = setup();
    const view = await service.create(USER_ID, dto({ includeNearby }));
    expect(prisma.trip.create.mock.calls[0][0].data.includeNearby).toBe(includeNearby);
    expect(view.includeNearby).toBe(includeNearby);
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

  it('makes a trip without dateFlex a FIXED one, in the stored row and in the answer', async () => {
    const { service, prisma } = setup();
    const view = await service.create(USER_ID, dto());
    expect(prisma.trip.create.mock.calls[0][0].data.dateFlex).toBe('FIXED');
    expect(view.dateFlex).toBe('FIXED');
  });

  it.each(['WEEKENDS', 'ANYTIME'] as const)('stores and returns dateFlex %s', async (dateFlex) => {
    const { service, prisma } = setup();
    const view = await service.create(USER_ID, dto({ dateFlex, dateFrom: '2026-12-12', dateTo: '2027-01-12' }));
    expect(prisma.trip.create.mock.calls[0][0].data.dateFlex).toBe(dateFlex);
    expect(view.dateFlex).toBe(dateFlex);
  });

  it('keeps the 30-day span for an explicit FIXED trip', async () => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFlex: 'FIXED', dateFrom: '2026-12-20', dateTo: '2027-01-19' }))).resolves.toBeDefined();
    await expect(service.create(USER_ID, dto({ dateFlex: 'FIXED', dateFrom: '2026-12-20', dateTo: '2027-01-20' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['WEEKENDS', 'ANYTIME'] as const)('allows a %s span of 92 days and rejects 93', async (dateFlex) => {
    const { service } = setup();
    await expect(service.create(USER_ID, dto({ dateFlex, dateFrom: '2026-12-20', dateTo: '2027-03-22' }))).resolves.toBeDefined(); // 92 days
    await expect(service.create(USER_ID, dto({ dateFlex, dateFrom: '2026-12-20', dateTo: '2027-03-23' }))).rejects.toThrow('A trip can span at most 92 days');
  });

  it('still rejects a past start, an end before the start and a start over 365 days ahead for flexible trips', async () => {
    const { service } = setup();
    for (const dateFlex of ['WEEKENDS', 'ANYTIME'] as const) {
      await expect(service.create(USER_ID, dto({ dateFlex, dateFrom: '2026-12-11', dateTo: '2027-01-11' }))).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.create(USER_ID, dto({ dateFlex, dateFrom: '2026-12-20', dateTo: '2026-12-19' }))).rejects.toBeInstanceOf(BadRequestException);
      await expect(service.create(USER_ID, dto({ dateFlex, dateFrom: '2027-12-13', dateTo: '2028-01-13' }))).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('answers 400 "Pick a range with a weekend in it" for a WEEKENDS range with no Saturday or Sunday, and takes it for ANYTIME', async () => {
    const { service } = setup();
    const weekdays = { dateFrom: '2026-12-14', dateTo: '2026-12-18' }; // Mon-Fri
    await expect(service.create(USER_ID, dto({ dateFlex: 'WEEKENDS', ...weekdays }))).rejects.toThrow('Pick a range with a weekend in it');
    await expect(service.create(USER_ID, dto({ dateFlex: 'WEEKENDS', ...weekdays }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(USER_ID, dto({ dateFlex: 'ANYTIME', ...weekdays }))).resolves.toBeDefined();
    await expect(service.create(USER_ID, dto({ dateFlex: 'WEEKENDS', dateFrom: '2026-12-14', dateTo: '2026-12-19' }))).resolves.toBeDefined(); // ends on a Saturday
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
  const closeSetup = (closed: { isGroup: boolean }[], declined: object[] = []) => {
    const base = setup();
    const tripMember = { updateManyAndReturn: jest.fn().mockResolvedValue(declined), findMany: jest.fn().mockResolvedValue([{ tripId: 'trip-9', userId: USER_ID }, { tripId: 'trip-9', userId: 'member-1' }]) };
    Object.assign(base.prisma, { tripMember });
    Object.assign(base.prisma.trip, { updateManyAndReturn: jest.fn().mockResolvedValue(closed) });
    const realtime = { emit: jest.fn() };
    const service = new TripsService(base.prisma as never, base.storage as never, realtime as never, { notify: jest.fn() } as never, base.reviews as never, null);
    return { ...base, service, tripMember, realtime, trip: base.prisma.trip as unknown as { updateManyAndReturn: jest.Mock } };
  };

  it('closes only the owner\'s trip and answers 404 for anyone else\'s', async () => {
    const { service, trip } = closeSetup([]);

    await expect(service.close(USER_ID, 'trip-9')).rejects.toMatchObject({ status: 404 });
    expect(trip.updateManyAndReturn.mock.calls[0][0].where).toEqual({ id: 'trip-9', ownerId: USER_ID });
  });

  it('closing a group trip ends the group: pending requests are declined under the group lock, and the members are told', async () => {
    const { service, prisma, tripMember, realtime } = closeSetup([{ isGroup: true }], [{ tripId: 'trip-9', userId: 'asker' }]);

    await service.close(USER_ID, 'trip-9');

    expect(prisma.$executeRaw.mock.calls[0].slice(1)).toEqual(['group:trip-9']);
    expect(tripMember.updateManyAndReturn.mock.calls[0][0]).toMatchObject({ where: { tripId: 'trip-9', status: 'PENDING' }, data: { status: 'DECLINED' } });
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining([USER_ID, 'member-1', 'asker']), 'group-updated', { tripId: 'trip-9' });
  });

  it('closing a group trip also ends the live location shared in the group, in the same transaction', async () => {
    const { service, prisma } = closeSetup([{ isGroup: true }]);

    await service.close(USER_ID, 'trip-9');

    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({ audience: 'GROUP', tripId: 'trip-9' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('closing a solo trip touches no group and sends no group event', async () => {
    const { service, prisma, tripMember, realtime } = closeSetup([{ isGroup: false }]);

    await service.close(USER_ID, 'trip-9');

    expect(prisma.locationShare.findMany).not.toHaveBeenCalled();
    expect(tripMember.updateManyAndReturn).not.toHaveBeenCalled();
    expect(realtime.emit).not.toHaveBeenCalled();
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
  includeNearby: true,
  lookingFor: 'ANY',
  ...overrides,
});

const targetRow = (overrides = {}) => ({
  id: 'trip-t',
  ownerId: 'owner-1',
  dateFrom: new Date('2026-12-21T00:00:00Z'),
  dateTo: new Date('2026-12-23T00:00:00Z'),
  dateFlex: 'WEEKENDS',
  includeNearby: true,
  mode: 'BUS',
  lookingFor: 'ANY',
  note: null,
  sourceCityId: 1,
  sourceCity: JAIPUR,
  destCityId: 2,
  destCity: MANALI,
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
    interests: ['TREKKING', 'FOOD'],
    travelStyle: 'MID_RANGE',
    sleepHabit: null,
    smoking: 'NO',
    drinking: null,
    prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti in winter' }],
    instagram: 'meera.travels',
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
    notification: { createMany: jest.fn().mockResolvedValue({ count: 2 }), updateMany: jest.fn().mockResolvedValue({ count: 0 }), groupBy: jest.fn().mockResolvedValue([]) },
  });
  const realtime = { emit: jest.fn() };
  const push = { notify: jest.fn() };
  const service = new TripsService(prisma as never, base.storage as never, realtime as never, push as never, base.reviews as never, null);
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

  it('lists the deck rule, hides trips I already swiped from this trip and returns 20 with hasMore', async () => {
    const { service, prisma } = swipeSetup();
    prisma.trip.findMany.mockResolvedValue(Array.from({ length: 21 }, (_, i) => targetRow({ id: `t${i}` })));

    const result = await service.deck(USER_ID, 'trip-m', {});

    expect(result.items).toHaveLength(20);
    expect(result.hasMore).toBe(true);
    const args = prisma.trip.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({ status: 'OPEN', ownerId: { not: USER_ID } });
    // Only a PASS hides a group trip: a trip I liked before it became a group comes back, so I can ask to join.
    expect(args.where.OR).toEqual([{ swipesReceived: { none: { tripId: 'trip-m' } } }, { isGroup: true, swipesReceived: { none: { tripId: 'trip-m', action: 'PASS' } } }]);
    expect(args.where).not.toHaveProperty('swipesReceived');
    expect(args.orderBy).toEqual([{ dateFrom: 'asc' }, { id: 'asc' }]);
    // The deck is ranked in memory over the first 300 eligible trips, so there is no cursor filter in the query.
    expect(args.take).toBe(300);
    // Manali, with Kullu and Kasol within 50 km, and the same switch on the other trip.
    expect(args.where.AND).toEqual({ OR: [{ destCityId: 2 }, { includeNearby: true, destCityId: { in: [6, 7] } }] });
  });

  it('marks the new-traveller notifications of this trip as read when the deck opens from the top, and not when it pages on', async () => {
    const { service, prisma } = swipeSetup();
    await service.deck(USER_ID, 'trip-m', {});
    expect(prisma.notification.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.notification.updateMany).toHaveBeenCalledWith({ where: { userId: USER_ID, tripId: 'trip-m', type: 'NEW_TRAVELLER', read: false }, data: { read: true } });

    prisma.notification.updateMany.mockClear();
    prisma.trip.findFirst = jest.fn().mockResolvedValueOnce(farTrip()).mockResolvedValueOnce(targetRow({ id: 'cursor' }));
    await service.deck(USER_ID, 'trip-m', { after: 'cursor' });
    expect(prisma.notification.updateMany).not.toHaveBeenCalled();
  });

  it('answers 400 for an unknown cursor', async () => {
    const { service, prisma } = swipeSetup();
    prisma.trip.findFirst = jest.fn().mockResolvedValueOnce(farTrip()).mockResolvedValueOnce(null);
    await expect(service.deck(USER_ID, 'trip-m', { after: 'nope' })).rejects.toMatchObject({ status: 400, response: { message: 'Unknown trip' } });
  });

  describe('ranking by what the viewer has in common', () => {
    const day = (n: number) => new Date(Date.UTC(2026, 11, 14 + n));
    // Owners share 0, 1 or 2 of the viewer's two interests, in a pattern that is not sorted by date.
    const candidate = (i: number) => {
      const shared = ['TREKKING', 'FOOD'].slice(0, i % 3);
      return targetRow({ id: `t${String(i).padStart(2, '0')}`, ownerId: `o${i}`, dateFrom: day(i % 10), owner: { ...targetRow().owner, id: `o${i}`, interests: shared, travelStyle: null, smoking: null } });
    };
    const rows = Array.from({ length: 45 }, (_, i) => candidate(i)).sort((a, b) => a.dateFrom.getTime() - b.dateFrom.getTime() || (a.id < b.id ? -1 : 1));

    function deckSetup() {
      const ctx = swipeSetup({ me: completeUser({ interests: ['TREKKING', 'FOOD'] }) });
      ctx.prisma.trip.findMany.mockResolvedValue(rows);
      // My trip, or the cursor trip looked up by id.
      ctx.prisma.trip.findFirst = jest.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(where.id === 'trip-m' ? farTrip() : (rows.find((r) => r.id === where.id) ?? null)));
      return ctx;
    }

    it('shows more in common first, then the earlier trip, then the smaller id, and puts the count on each card', async () => {
      const { service } = deckSetup();

      const { items } = await service.deck(USER_ID, 'trip-m', {});

      const expected = rows.map((r) => ({ id: r.id, score: r.owner.interests.length, date: r.dateFrom.getTime() })).sort((a, b) => b.score - a.score || a.date - b.date || (a.id < b.id ? -1 : 1));
      expect(items.map((item) => [item.id, item.inCommon])).toEqual(expected.slice(0, 20).map((e) => [e.id, e.score]));
      expect(items[0].inCommon).toBe(2);
    });

    it('pages through every card once with the last card id as cursor, across different scores', async () => {
      const { service } = deckSetup();
      const seen: string[] = [];
      let after: string | undefined;
      let hasMore = true;
      let pages = 0;
      while (hasMore) {
        const page = await service.deck(USER_ID, 'trip-m', { after });
        seen.push(...page.items.map((item) => item.id));
        hasMore = page.hasMore;
        after = page.items.at(-1)?.id;
        pages += 1;
      }
      const { items: firstPage } = await service.deck(USER_ID, 'trip-m', {});
      expect(pages).toBe(3);
      expect(seen).toHaveLength(45);
      expect(new Set(seen).size).toBe(45);
      expect(seen.slice(0, 20)).toEqual(firstPage.map((item) => item.id));
    });

    it('keeps its place when the cursor card has already been swiped and left the list', async () => {
      const { service, prisma } = deckSetup();
      const first = await service.deck(USER_ID, 'trip-m', {});
      const cursor = first.items.at(-1)!.id;
      prisma.trip.findMany.mockResolvedValue(rows.filter((r) => !first.items.some((item) => item.id === r.id)));

      const second = await service.deck(USER_ID, 'trip-m', { after: cursor });

      expect(second.items.map((item) => item.id)).not.toContain(cursor);
      expect(second.items).toHaveLength(20);
      expect(second.items[0].inCommon).toBeLessThanOrEqual(first.items.at(-1)!.inCommon);
    });

    it('loads the cursor trip with only the five traits of its owner', async () => {
      const { service, prisma } = deckSetup();
      await service.deck(USER_ID, 'trip-m', { after: 't01' });
      expect(prisma.trip.findFirst.mock.calls[1][0]).toEqual({
        where: { id: 't01' },
        select: { id: true, dateFrom: true, destCityId: true, owner: { select: { interests: true, travelStyle: true, sleepHabit: true, smoking: true, drinking: true } } },
      });
    });
  });

  it('shapes each card with the owner summary and bio, and never a phone number or swipe information', async () => {
    const { service, prisma, storage } = swipeSetup({ me: completeUser({ interests: ['FOOD', 'TREKKING'], smoking: 'NO' }) });
    prisma.trip.findMany.mockResolvedValue([targetRow()]);

    const result = await service.deck(USER_ID, 'trip-m', {});

    expect(result.hasMore).toBe(false);
    expect(result.items[0]).toEqual({
      id: 'trip-t',
      sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
      destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
      dateFrom: '2026-12-21',
      dateTo: '2026-12-23',
      dateFlex: 'WEEKENDS',
      includeNearby: true,
      mode: 'BUS',
      lookingFor: 'ANY',
      note: null,
      group: null,
      distanceKm: null, // the same city
      sameTrain: null,
      inCommon: 3, // two interests and the smoking choice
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
        travelStyle: 'MID_RANGE',
        sleepHabit: null,
        smoking: 'NO',
        drinking: null,
        interests: ['TREKKING', 'FOOD'],
        prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti in winter' }],
        instagramLinked: true,
      },
    });
    // The handle is contact information: the card only says that one is linked.
    expect(JSON.stringify(result)).not.toContain('meera.travels');
    expect(JSON.stringify(result)).not.toMatch(/phone|\+91|swipe|like/i);
    expect(storage.createViewUrl).toHaveBeenCalledWith('photos/o', '"e"');
  });
});

describe('TripsService.deck: nearby destinations', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 11, 20 + n));
  // `shared` is how many of the viewer's two interests the owner has.
  const row = (id: string, destCity: { id: number }, { shared = 0, from = 0 } = {}) =>
    targetRow({ id, ownerId: `o-${id}`, destCity, destCityId: destCity.id, dateFrom: day(from), owner: { ...targetRow().owner, id: `o-${id}`, interests: ['TREKKING', 'FOOD'].slice(0, shared), travelStyle: null, smoking: null } });

  // My trip is to Manali. findFirst answers my trip, or a cursor trip by its id.
  function nearbySetup(rows: ReturnType<typeof row>[], myTrip = farTrip()) {
    const ctx = swipeSetup({ me: completeUser({ interests: ['TREKKING', 'FOOD'] }), myTrip });
    ctx.prisma.trip.findMany.mockResolvedValue(rows);
    ctx.prisma.trip.findFirst = jest.fn().mockImplementation(({ where }: { where: { id: string } }) => Promise.resolve(where.id === 'trip-m' ? myTrip : (rows.find((r) => r.id === where.id) ?? null)));
    return ctx;
  }

  it('shows the same destination first, then the nearby ones, whatever they have in common or when they go', async () => {
    const { service } = nearbySetup([
      row('n1', KULLU, { shared: 2, from: 0 }),
      row('n2', KASOL, { shared: 2, from: 0 }),
      row('s1', MANALI, { shared: 0, from: 9 }),
      row('s2', MANALI, { shared: 1, from: 5 }),
    ]);

    const { items } = await service.deck(USER_ID, 'trip-m', {});

    expect(items.map((item) => item.id)).toEqual(['s2', 's1', 'n1', 'n2']);
  });

  it('puts distanceKm on each card: null for the same city, else the straight-line distance rounded to a whole km', async () => {
    const { service } = nearbySetup([row('s', MANALI), row('n1', KULLU, { from: 1 }), row('n2', KASOL, { from: 2 })]);

    const { items } = await service.deck(USER_ID, 'trip-m', {});

    expect(items.map((item) => [item.id, item.distanceKm])).toEqual([['s', null], ['n1', 32], ['n2', 28]]);
    expect(items.map((item) => item.destCity)).toEqual([
      { id: 2, name: 'Manali', state: 'Himachal Pradesh' },
      { id: 6, name: 'Kullu', state: 'Himachal Pradesh' },
      { id: 7, name: 'Kasol', state: 'Himachal Pradesh' },
    ]);
  });

  it('loads the 156 cities once for all decks and swipes, with only the id and coordinates', async () => {
    const { service, prisma } = nearbySetup([row('trip-t', MANALI)]);
    await service.deck(USER_ID, 'trip-m', {});
    await service.deck(USER_ID, 'trip-m', {});
    await service.swipe(USER_ID, 'trip-m', swipeDto({ action: 'PASS' }));
    expect(prisma.city.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.city.findMany).toHaveBeenCalledWith({ select: { id: true, lat: true, lng: true } });
  });

  it('tries the load again after it failed, instead of caching the failure', async () => {
    const { service, prisma } = nearbySetup([row('s', MANALI)]);
    prisma.city.findMany.mockRejectedValueOnce(new Error('db down')).mockResolvedValue(CITIES);
    await expect(service.deck(USER_ID, 'trip-m', {})).rejects.toThrow('db down');
    await expect(service.deck(USER_ID, 'trip-m', {})).resolves.toBeDefined();
  });

  it('asks for the same city only when my switch is off, and when my destination has no coordinates or nothing near it', async () => {
    for (const { myTrip, cities } of [
      { myTrip: farTrip({ includeNearby: false }), cities: CITIES },
      { myTrip: farTrip(), cities: CITIES.map((city) => (city.id === 2 ? { ...city, lat: null, lng: null } : city)) },
      { myTrip: farTrip({ destCityId: 8 }), cities: CITIES }, // Shimla
    ]) {
      const { service, prisma } = nearbySetup([row('s', MANALI)], myTrip);
      prisma.city.findMany.mockResolvedValue(cities);
      await service.deck(USER_ID, 'trip-m', {});
      const where = prisma.trip.findMany.mock.calls[0][0].where;
      expect(where.destCityId).toBe(myTrip.destCityId);
      expect(where).not.toHaveProperty('AND');
    }
  });

  describe('paging across the boundary between the same city and nearby ones', () => {
    // 21 trips to Manali and 25 nearby: the first page is all Manali but one, the second page crosses to Kullu and Kasol.
    const same = Array.from({ length: 21 }, (_, i) => row(`s${String(i).padStart(2, '0')}`, MANALI, { shared: i % 3, from: i % 7 }));
    const near = Array.from({ length: 25 }, (_, i) => row(`n${String(i).padStart(2, '0')}`, i % 2 ? KASOL : KULLU, { shared: i % 3, from: i % 7 }));
    const inOrder = (rows: typeof same, nearby: boolean) => rows.map((r) => ({ id: r.id, nearby, score: r.owner.interests.length, date: r.dateFrom.getTime() })).sort((a, b) => b.score - a.score || a.date - b.date || (a.id < b.id ? -1 : 1));
    const expectedOrder = [...inOrder(same, false), ...inOrder(near, true)].map((card) => card.id);
    const rows = [...near, ...same].sort((a, b) => a.dateFrom.getTime() - b.dateFrom.getTime() || (a.id < b.id ? -1 : 1));

    it('lists every card once, in order, page after page', async () => {
      const { service } = nearbySetup(rows);
      const seen: string[] = [];
      let after: string | undefined;
      let hasMore = true;
      while (hasMore) {
        const page = await service.deck(USER_ID, 'trip-m', { after });
        seen.push(...page.items.map((item) => item.id));
        hasMore = page.hasMore;
        after = page.items.at(-1)?.id;
      }
      expect(seen).toEqual(expectedOrder);
    });

    it('goes on with the first nearby card after the last card of the same city, and with a same-city card before it', async () => {
      const { service } = nearbySetup(rows);
      const lastSame = expectedOrder[20];
      const afterLastSame = await service.deck(USER_ID, 'trip-m', { after: lastSame });
      expect(afterLastSame.items.map((item) => item.id)).toEqual(expectedOrder.slice(21, 41));
      expect(afterLastSame.items[0].distanceKm).not.toBeNull();
      const beforeBoundary = await service.deck(USER_ID, 'trip-m', { after: expectedOrder[19] });
      expect(beforeBoundary.items.map((item) => item.id)).toEqual(expectedOrder.slice(20, 40));
      expect(beforeBoundary.items[0].distanceKm).toBeNull();
    });

    it('keeps its place when the cursor card has left the list, on either side of the boundary', async () => {
      const { service, prisma } = nearbySetup(rows);
      for (const cursor of [expectedOrder[20], expectedOrder[30]]) {
        const index = expectedOrder.indexOf(cursor);
        prisma.trip.findMany.mockResolvedValue(rows.filter((r) => expectedOrder.indexOf(r.id) > index));
        const page = await service.deck(USER_ID, 'trip-m', { after: cursor });
        expect(page.items.map((item) => item.id)).toEqual(expectedOrder.slice(index + 1, index + 21));
      }
    });
  });

  it('every deck check uses the nearby rule: the swipe re-check, the join request and the undo', async () => {
    const nearbyRule = { OR: [{ destCityId: 2 }, { includeNearby: true, destCityId: { in: [6, 7] } }] };

    const swipe = swipeSetup();
    await swipe.service.swipe(USER_ID, 'trip-m', swipeDto());
    expect(swipe.prisma.trip.findFirst.mock.calls[1][0].where.AND).toEqual(nearbyRule);

    const join = groupSetup({ me: completeUser({ verificationStatus: 'APPROVED' }), target: groupTrip() });
    await join.service.requestJoin(USER_ID, 'trip-m', { targetTripId: 'trip-t' });
    expect(join.trip.findFirst.mock.calls[1][0].where.AND).toEqual(nearbyRule);

    const undo = swipeSetup();
    undo.prisma.swipe.findFirst.mockResolvedValue({ targetTripId: 'trip-t' });
    await undo.service.undoPass(USER_ID, 'trip-m');
    expect(undo.prisma.trip.findFirst.mock.calls[1][0].where.AND).toEqual(nearbyRule);
  });

  it('a card that comes back by undo carries its distance too', async () => {
    const { service, prisma } = swipeSetup({ target: row('n', KULLU) });
    prisma.swipe.findFirst.mockResolvedValue({ targetTripId: 'n' });
    const { item } = await service.undoPass(USER_ID, 'trip-m');
    expect(item).toMatchObject({ id: 'n', includeNearby: true, distanceKm: 32 });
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
    expect(result.item).toMatchObject({ id: 'trip-t', inCommon: 0, owner: { instagramLinked: true } });
    expect(JSON.stringify(result)).not.toContain('meera.travels');

    prisma.trip.findFirst.mockResolvedValueOnce(farTrip());
    prisma.swipe.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.undoPass(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 409 });
  });
});

const groupTrip = (overrides = {}) => targetRow({ isGroup: true, ...overrides });

// swipeSetup plus the group tables.
function groupSetup(opts: Parameters<typeof swipeSetup>[0] & { memberCount?: number; todaysJoins?: number; created?: number } = {}) {
  const base = swipeSetup(opts);
  const tripMember = {
    count: jest.fn().mockImplementation(({ where }) => Promise.resolve(where.status === 'MEMBER' ? (opts.memberCount ?? 1) : (opts.todaysJoins ?? 0))),
    createMany: jest.fn().mockResolvedValue({ count: opts.created ?? 1 }),
    groupBy: jest.fn().mockResolvedValue([]),
    findMany: jest.fn().mockResolvedValue([]),
  };
  Object.assign(base.prisma, { tripMember });
  Object.assign(base.prisma.trip, { updateMany: jest.fn().mockResolvedValue({ count: 1 }) });
  return { ...base, tripMember, trip: base.prisma.trip as unknown as { updateMany: jest.Mock; findFirst: jest.Mock; findMany: jest.Mock } };
}

describe('TripsService.announceNewTrip', () => {
  const newTrip = { id: 'trip-new', dateFrom: new Date('2026-12-20T00:00:00Z'), dateTo: new Date('2026-12-25T00:00:00Z'), destCityId: 2, lookingFor: 'ANY', includeNearby: true, destCity: MANALI } as never;
  const poster = { id: 'poster', name: 'Asha Rao', gender: 'FEMALE' } as never;
  const recipient = (id: string, ownerId = `o-${id}`, notifyNewTravellers = true) => ({ id, ownerId, owner: { notifyNewTravellers } });

  function announceSetup(recipients: ReturnType<typeof recipient>[], hadOneToday: string[] = []) {
    const base = swipeSetup();
    base.prisma.trip.findMany.mockResolvedValue(recipients);
    base.prisma.notification.groupBy.mockResolvedValue(hadOneToday.map((tripId) => ({ tripId })));
    const deliver = jest.fn().mockResolvedValue(undefined);
    const service = new TripsService(base.prisma as never, base.storage as never, base.realtime as never, { deliver } as never, base.reviews as never, null);
    return { ...base, service, deliver };
  }

  it('asks for the deck rule of the new trip, without group trips, 500 at most, and writes one row per trip under the lock', async () => {
    const { service, prisma } = announceSetup([recipient('t1'), recipient('t2')]);

    await service.announceNewTrip(newTrip, poster, NOW);

    const query = prisma.trip.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({ isGroup: false, status: 'OPEN', ownerId: { not: 'poster' } });
    expect(query).toMatchObject({ take: 500, orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }] });
    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.notification.groupBy.mock.calls[0][0]).toMatchObject({ by: ['tripId'], where: { type: 'NEW_TRAVELLER', tripId: { in: ['t1', 't2'] }, createdAt: { gte: new Date('2026-12-11T18:30:00Z') } } });
    expect(prisma.notification.createMany.mock.calls[0][0].data).toEqual([
      { userId: 'o-t1', type: 'NEW_TRAVELLER', tripId: 't1', targetTripId: 'trip-new', createdAt: NOW },
      { userId: 'o-t2', type: 'NEW_TRAVELLER', tripId: 't2', targetTripId: 'trip-new', createdAt: NOW },
    ]);
  });

  it('pushes only trips with no row yet today whose owner has the switch on, once per person, in batches of 20', async () => {
    const trips = [recipient('had', 'o-had'), recipient('off', 'o-off', false), recipient('a1', 'o-a'), recipient('a2', 'o-a'), ...Array.from({ length: 40 }, (_, i) => recipient(`b${i}`))];
    const { service, deliver, realtime } = announceSetup(trips, ['had']);
    let running = 0;
    let busiest = 0;
    deliver.mockImplementation(async () => {
      busiest = Math.max(busiest, ++running);
      await new Promise((resolve) => setImmediate(resolve));
      running--;
    });

    await service.announceNewTrip(newTrip, poster, NOW);

    const pushedTo = deliver.mock.calls.map(([users, push]) => [users[0], push.url]);
    expect(pushedTo).toHaveLength(41);
    expect(pushedTo).toContainEqual(['o-a', 'search?trip=a1']);
    expect(pushedTo).not.toContainEqual(['o-a', 'search?trip=a2']);
    expect(pushedTo.map(([user]) => user)).not.toEqual(expect.arrayContaining(['o-had']));
    expect(pushedTo.map(([user]) => user)).not.toEqual(expect.arrayContaining(['o-off']));
    expect(deliver.mock.calls[0][1]).toEqual({ title: 'New traveller to Manali', body: 'Asha is going 20 Dec – 25 Dec', url: 'search?trip=a1', tag: 'new-traveller-a1' });
    expect(busiest).toBe(20);
    // Everyone with a matching trip gets the in-app event, the opted-out and the limited ones too.
    expect(realtime.emit).toHaveBeenCalledWith(expect.arrayContaining(['o-had', 'o-off', 'o-a']), 'notification', { type: 'NEW_TRAVELLER' });
  });

  it('does nothing when no trip matches, and one failed push does not stop the rest', async () => {
    const none = announceSetup([]);
    await none.service.announceNewTrip(newTrip, poster, NOW);
    expect(none.prisma.$transaction).not.toHaveBeenCalled();

    const { service, deliver } = announceSetup([recipient('t1'), recipient('t2')]);
    deliver.mockRejectedValueOnce(new Error('db down'));
    await service.announceNewTrip(newTrip, poster, NOW);
    expect(deliver).toHaveBeenCalledTimes(2);
  });
});

describe('TripsService.makeGroup', () => {
  const verifiedHost = completeUser({ verificationStatus: 'APPROVED' });

  it('turns my open trip into a group and adds me as its first member, in one transaction', async () => {
    const { service, trip, tripMember } = groupSetup({ me: verifiedHost });

    await service.makeGroup(USER_ID, 'trip-m');

    expect(trip.updateMany).toHaveBeenCalledWith({ where: { id: 'trip-m', ownerId: USER_ID, status: 'OPEN' }, data: { isGroup: true } });
    expect(tripMember.createMany).toHaveBeenCalledWith({ data: [{ tripId: 'trip-m', userId: USER_ID, status: 'MEMBER' }], skipDuplicates: true });
  });

  it('is a no-op for a trip that is already a group (repeat taps and retries are safe)', async () => {
    const { service, trip, tripMember } = groupSetup({ me: verifiedHost, myTrip: farTrip({ isGroup: true }) });

    await service.makeGroup(USER_ID, 'trip-m');

    expect(trip.updateMany).not.toHaveBeenCalled();
    expect(tripMember.createMany).not.toHaveBeenCalled();
  });

  it('answers 404 for a trip that is not mine, 400 for a closed or ended trip', async () => {
    await expect(groupSetup({ me: verifiedHost, myTrip: null }).service.makeGroup(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 404 });
    for (const myTrip of [farTrip({ status: 'CLOSED' }), farTrip({ dateTo: new Date('2026-12-11T00:00:00Z') })]) {
      await expect(groupSetup({ me: verifiedHost, myTrip }).service.makeGroup(USER_ID, 'trip-m')).rejects.toMatchObject({
        status: 400,
        response: { message: 'This trip is no longer open' },
      });
    }
  });

  it('answers 403 when the host has not verified their ID, and 403 when the profile is incomplete; nothing is written', async () => {
    const unverified = groupSetup({ me: completeUser({ verificationStatus: 'PENDING' }) });
    await expect(unverified.service.makeGroup(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 403, response: { message: 'Verify your ID before starting a group' } });
    const incomplete = groupSetup({ me: completeUser({ languages: [], verificationStatus: 'APPROVED' }) });
    await expect(incomplete.service.makeGroup(USER_ID, 'trip-m')).rejects.toMatchObject({ status: 403, response: { message: 'Complete your profile first' } });
    expect(unverified.tripMember.createMany).not.toHaveBeenCalled();
    expect(incomplete.trip.updateMany).not.toHaveBeenCalled();
  });
});

describe('TripsService.requestJoin', () => {
  const verified = completeUser({ verificationStatus: 'APPROVED' });
  const join = { targetTripId: 'trip-t' };
  const target = () => groupTrip({ owner: { ...targetRow().owner, name: 'Meera Rao' } });

  it('creates a PENDING row carrying my own trip preference, under the per-person lock, and tells the host by event and push (first name only)', async () => {
    const { service, prisma, tripMember, realtime, push } = groupSetup({ me: verified, target: target(), myTrip: farTrip({ lookingFor: 'WOMEN' }) });

    await expect(service.requestJoin(USER_ID, 'trip-m', join)).resolves.toEqual({ status: 'PENDING' });

    expect(prisma.$executeRaw.mock.calls[0].slice(1)).toEqual([`joins:${USER_ID}`]);
    expect(tripMember.createMany).toHaveBeenCalledWith({
      data: [{ tripId: 'trip-t', userId: USER_ID, status: 'PENDING', lookingFor: 'WOMEN' }],
      skipDuplicates: true,
    });
    expect(realtime.emit).toHaveBeenCalledWith(['owner-1', USER_ID], 'group-updated', { tripId: 'trip-t' });
    expect(push.notify).toHaveBeenCalledWith(['owner-1'], {
      title: 'New join request',
      body: 'Asha wants to join your Manali trip',
      url: 'groups/trip-t',
      tag: 'group-trip-t-requests',
    });
  });

  it('finds the target only through the deck rule and only if it is a group trip, else 404 (a hidden trip is not revealed)', async () => {
    const { service, trip } = groupSetup({ me: verified, target: null });

    await expect(service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({ status: 404, response: { message: 'Trip not found' } });

    const where = trip.findFirst.mock.calls[1][0].where;
    expect(where).toMatchObject({ id: 'trip-t', isGroup: true, status: 'OPEN', ownerId: { not: USER_ID } });
    expect(where.members).toBeDefined(); // the deck rule: no row of mine, no block with a member, gender rule
  });

  it('answers 403 when I am not verified, and 403 for an incomplete profile; 404 and 400 for my own trip', async () => {
    await expect(groupSetup({ me: completeUser({ verificationStatus: 'NONE' }) }).service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({
      status: 403,
      response: { message: 'Verify your ID before asking to join' },
    });
    await expect(groupSetup({ me: completeUser({ languages: [] }) }).service.requestJoin(USER_ID, 'trip-m', join)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(groupSetup({ me: verified, myTrip: null }).service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({ status: 404 });
    await expect(groupSetup({ me: verified, myTrip: farTrip({ status: 'CLOSED' }) }).service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({
      status: 400,
      response: { message: 'This trip is no longer open' },
    });
  });

  it('answers 409 when my own trip is a group: group trips grow by join requests', async () => {
    const { service, tripMember } = groupSetup({ me: verified, myTrip: farTrip({ isGroup: true }) });
    await expect(service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({ status: 409, response: { message: 'Group trips grow by join requests' } });
    expect(tripMember.createMany).not.toHaveBeenCalled();
  });

  it('answers 429 for the 11th join request of the Indian day (the host row of my own groups does not count)', async () => {
    const { service, tripMember } = groupSetup({ me: verified, target: target(), todaysJoins: 10 });

    await expect(service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({ status: 429, response: 'You have sent too many join requests today' });

    expect(tripMember.count.mock.calls[0][0].where).toEqual({
      userId: USER_ID,
      createdAt: { gte: new Date('2026-12-11T18:30:00Z') }, // midnight IST of 12 December
      trip: { ownerId: { not: USER_ID } },
    });
    expect(tripMember.createMany).not.toHaveBeenCalled();
  });

  it('answers 409 when the group already has 6 members, and creates nothing', async () => {
    const { service, tripMember } = groupSetup({ me: verified, target: target(), memberCount: 6 });
    await expect(service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({ status: 409, response: { message: 'This group is full' } });
    expect(tripMember.createMany).not.toHaveBeenCalled();
  });

  it('answers 404 when a row of mine appeared in the meantime (the create was skipped), with no event or push', async () => {
    const { service, realtime, push } = groupSetup({ me: verified, target: target(), created: 0 });
    await expect(service.requestJoin(USER_ID, 'trip-m', join)).rejects.toMatchObject({ status: 404 });
    expect(realtime.emit).not.toHaveBeenCalled();
    expect(push.notify).not.toHaveBeenCalled();
  });
});

describe('TripsService: group trips and the swipe routes', () => {
  it('a LIKE on a group trip answers 409 "Update Saathi to ask to join" and stores nothing; a PASS still works', async () => {
    const like = groupSetup({ target: groupTrip() });
    await expect(like.service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({
      status: 409,
      response: { message: 'This is a group trip. Update Saathi to ask to join.' },
    });
    expect(like.prisma.swipe.createMany).not.toHaveBeenCalled();
    expect(like.prisma.request.create).not.toHaveBeenCalled();

    const pass = groupSetup({ target: groupTrip() });
    await expect(pass.service.swipe(USER_ID, 'trip-m', swipeDto({ action: 'PASS' }))).resolves.toEqual({ matched: false });
    expect(pass.prisma.swipe.createMany).toHaveBeenCalledTimes(1);
  });

  it('a group trip outside the deck rule is still a plain 404, not a 409 (nothing is revealed)', async () => {
    const { service } = groupSetup({ target: null });
    await expect(service.swipe(USER_ID, 'trip-m', swipeDto())).rejects.toMatchObject({ status: 404 });
  });

  it('the host of a group trip has no deck and no swipes: 409 "Group trips grow by join requests"', async () => {
    const { service, prisma } = groupSetup({ myTrip: farTrip({ isGroup: true }) });
    await expect(service.deck(USER_ID, 'trip-m', {})).rejects.toMatchObject({ status: 409, response: { message: 'Group trips grow by join requests' } });
    expect(prisma.trip.findMany).not.toHaveBeenCalled();

    const swipe = groupSetup({ myTrip: farTrip({ isGroup: true }) });
    await expect(swipe.service.swipe(USER_ID, 'trip-m', swipeDto({ action: 'PASS' }))).rejects.toMatchObject({ status: 409, response: { message: 'Group trips grow by join requests' } });
    expect(swipe.prisma.swipe.createMany).not.toHaveBeenCalled();
  });
});

describe('TripsService: the group part of a card and of my trips', () => {
  it('a deck card of a group trip carries the member count, the maximum and the gender mix as counts only; a solo card has group null', async () => {
    const { service, prisma, tripMember } = groupSetup();
    prisma.trip.findMany.mockResolvedValue([groupTrip({ id: 'g1' }), targetRow({ id: 's1' })]);
    tripMember.findMany.mockResolvedValue([
      { tripId: 'g1', user: { gender: 'FEMALE' } },
      { tripId: 'g1', user: { gender: 'FEMALE' } },
      { tripId: 'g1', user: { gender: 'MALE' } },
    ]);

    const { items } = await service.deck(USER_ID, 'trip-m', {});

    expect(items[0].group).toEqual({ memberCount: 3, maxMembers: 6, genderCounts: { FEMALE: 2, MALE: 1, OTHER: 0 } });
    expect(items[1].group).toBeNull();
    expect(tripMember.findMany.mock.calls[0][0].where).toEqual({ tripId: { in: ['g1'] }, status: 'MEMBER' }); // one query, group trips only
    expect(JSON.stringify(items[0].group)).not.toMatch(/userId|name|id"/);
  });

  it('the card an undo brings back carries the group part too', async () => {
    const { service, prisma, tripMember } = groupSetup({ target: groupTrip() });
    prisma.swipe.findFirst.mockResolvedValue({ targetTripId: 'trip-t' });
    tripMember.findMany.mockResolvedValue([{ tripId: 'trip-t', user: { gender: 'OTHER' } }]);

    const { item } = await service.undoPass(USER_ID, 'trip-m');

    expect(item?.group).toEqual({ memberCount: 1, maxMembers: 6, genderCounts: { FEMALE: 0, MALE: 0, OTHER: 1 } });
  });

  it('my trips: a group trip shows its member and request counts, a solo trip and a new trip show group null; no count query without a group trip', async () => {
    const { service, prisma, tripMember } = groupSetup();
    const row = (id: string, isGroup: boolean) => ({ id, isGroup, _count: { shares: isGroup ? 1 : 0 }, dateFlex: isGroup ? 'ANYTIME' : 'WEEKENDS', includeNearby: !isGroup, status: 'OPEN', createdAt: NOW, dateFrom: NOW, dateTo: NOW, mode: 'BUS', lookingFor: 'ANY', note: null, sourceCity: { id: 1, name: 'A', state: 'S' }, destCity: { id: 2, name: 'B', state: 'S' } });
    prisma.trip.findMany.mockResolvedValue([row('g', true), row('s', false)]);
    tripMember.groupBy.mockResolvedValue([
      { tripId: 'g', status: 'MEMBER', _count: { _all: 3 } },
      { tripId: 'g', status: 'PENDING', _count: { _all: 2 } },
    ]);

    const trips = await service.mine(USER_ID);

    expect(trips.map((trip) => trip.group)).toEqual([{ memberCount: 3, pendingCount: 2 }, null]);
    expect(trips.map((trip) => trip.dateFlex)).toEqual(['ANYTIME', 'WEEKENDS']);
    expect(trips.map((trip) => trip.includeNearby)).toEqual([false, true]);
    expect(trips.map((trip) => trip.sharing)).toEqual([true, false]);

    tripMember.groupBy.mockClear();
    prisma.trip.findMany.mockResolvedValue([row('s', false)]);
    await service.mine(USER_ID);
    expect(tripMember.groupBy).not.toHaveBeenCalled();
    // Nobody matches the new trip, so the fan-out has nothing to do.
    prisma.trip.findMany.mockResolvedValue([]);
    expect((await service.create(USER_ID, dto())).group).toBeNull();
  });
});

describe('TripsService train ticket (setTrain, clearTrain, trainCheck)', () => {
  const PNR = '1234567890';
  const ticket = (overrides: Partial<PnrTicket> = {}): PnrTicket => ({ trainNumber: '12951', trainName: 'Mumbai Rajdhani', journeyDate: '2026-12-22', coach: 'B4', status: 'CONFIRMED', ...overrides });
  const tripRow = (overrides = {}) => ({
    id: 'trip-1',
    ownerId: USER_ID,
    mode: 'TRAIN',
    status: 'OPEN',
    isGroup: false,
    dateFrom: new Date('2026-12-20T00:00:00Z'),
    dateTo: new Date('2026-12-25T00:00:00Z'),
    dateFlex: 'FIXED',
    includeNearby: true,
    lookingFor: 'ANY',
    note: null,
    createdAt: NOW,
    trainNumber: null,
    trainName: null,
    trainDate: null,
    trainCoach: null,
    ...overrides,
  });

  afterEach(() => jest.restoreAllMocks());

  function trainSetup(options: { trip?: object | null; lookup?: jest.Mock | null } = {}) {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const base = setup();
    const prisma = base.prisma as typeof base.prisma & { trip: Record<string, jest.Mock> };
    prisma.trip.findFirst = jest.fn().mockResolvedValue(options.trip === undefined ? tripRow() : options.trip);
    prisma.trip.update = jest.fn().mockImplementation(({ data }) =>
      Promise.resolve({ ...tripRow(), ...data, sourceCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' }, destCity: { id: 2, name: 'Manali', state: 'Himachal Pradesh' } }),
    );
    const lookup = options.lookup === undefined ? jest.fn().mockResolvedValue(ticket()) : options.lookup;
    const client = lookup && { lookup };
    const service = new TripsService(prisma as never, base.storage as never, { emit: jest.fn() } as never, { notify: jest.fn() } as never, base.reviews as never, client as never);
    return { service, prisma, lookup };
  }
  const fails = (kind: 'NOT_FOUND' | 'BUSY' | 'UNAVAILABLE') => jest.fn().mockRejectedValue(new PnrError(kind));

  it('stores the train number, name, date and coach, answers the trip view, and never passes the PNR to the database', async () => {
    const { service, prisma, lookup } = trainSetup();

    const view = await service.setTrain(USER_ID, 'trip-1', { pnr: PNR });

    expect(lookup).toHaveBeenCalledWith(PNR);
    expect(prisma.trip.update).toHaveBeenCalledTimes(1);
    const { where, data } = prisma.trip.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'trip-1' });
    expect(data).toEqual({ trainNumber: '12951', trainName: 'Mumbai Rajdhani', trainDate: new Date('2026-12-22T00:00:00Z'), trainCoach: 'B4' });
    expect(JSON.stringify(prisma.trip.update.mock.calls)).not.toContain(PNR);
    expect(view.train).toEqual({ number: '12951', name: 'Mumbai Rajdhani', date: '2026-12-22', coach: 'B4' });
  });

  it.each([
    ['waitlisted', ticket({ status: 'WAITLISTED', coach: 'B4' })],
    ['RAC', ticket({ status: 'RAC', coach: 'B4' })],
  ])('saves the train but no coach for a %s ticket', async (_label, answer) => {
    const { service, prisma } = trainSetup({ lookup: jest.fn().mockResolvedValue(answer) });

    await service.setTrain(USER_ID, 'trip-1', { pnr: PNR });

    expect(prisma.trip.update.mock.calls[0][0].data).toEqual(expect.objectContaining({ trainNumber: '12951', trainCoach: null }));
  });

  it('answers 404 for a trip that is not mine and 400 for a closed or ended one, before any lookup', async () => {
    const stranger = trainSetup({ trip: null });
    await expect(stranger.service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 404 });
    expect(stranger.prisma.trip.findFirst.mock.calls[0][0].where).toEqual({ id: 'trip-1', ownerId: USER_ID });
    const closed = trainSetup({ trip: tripRow({ status: 'CLOSED' }) });
    await expect(closed.service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 400 });
    const ended = trainSetup({ trip: tripRow({ dateTo: new Date('2026-12-01T00:00:00Z') }) });
    await expect(ended.service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 400 });
    for (const t of [stranger, closed, ended]) expect(t.lookup).not.toHaveBeenCalled();
  });

  it('answers 400 for a trip that is not a train trip, before any lookup', async () => {
    const { service, lookup } = trainSetup({ trip: tripRow({ mode: 'BUS' }) });

    await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 400, message: 'Only train trips can have a ticket' });
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each([
    ['not found', fails('NOT_FOUND'), 400, 'We could not find this PNR. Check the number.'],
    ['busy', fails('BUSY'), 503, 'Ticket check is busy. Try again later.'],
    ['unavailable', fails('UNAVAILABLE'), 503, 'Ticket check is not available'],
    ['an unexpected error', jest.fn().mockRejectedValue(new Error(`boom ${PNR}`)), 503, 'Ticket check is not available'],
    ['a cancelled ticket', jest.fn().mockResolvedValue(ticket({ status: 'CANCELLED', coach: null })), 400, 'This ticket is cancelled'],
    ['a journey before the trip', jest.fn().mockResolvedValue(ticket({ journeyDate: '2026-12-19' })), 400, "This ticket is for 19 Dec, outside this trip's dates"],
    ['a journey after the trip', jest.fn().mockResolvedValue(ticket({ journeyDate: '2026-12-26' })), 400, "This ticket is for 26 Dec, outside this trip's dates"],
  ])('%s: answers %i "%s", stores nothing, and the message holds no PNR', async (_label, lookup, status, message) => {
    const { service, prisma } = trainSetup({ lookup });

    const error = await service.setTrain(USER_ID, 'trip-1', { pnr: PNR }).catch((e) => e);

    expect(error).toMatchObject({ status, message });
    expect(JSON.stringify(error.getResponse())).not.toContain(PNR);
    expect(prisma.trip.update).not.toHaveBeenCalled();
  });

  it('accepts a journey on the first and the last day of the trip', async () => {
    for (const journeyDate of ['2026-12-20', '2026-12-25']) {
      const { service } = trainSetup({ lookup: jest.fn().mockResolvedValue(ticket({ journeyDate })) });
      await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).resolves.toBeDefined();
    }
  });

  it('answers 503 and makes no lookup when there is no provider, and does not use up the daily limit', async () => {
    const { service, prisma } = trainSetup({ lookup: null });

    await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 503, message: 'Ticket check is not available' });
    expect(service.trainCheck()).toEqual({ enabled: false });
    expect(prisma.trip.update).not.toHaveBeenCalled();
  });

  it('allows 5 lookups a day per person, counting failed ones, and answers 429 for the 6th without calling the provider', async () => {
    const { service, lookup } = trainSetup({ lookup: fails('NOT_FOUND') });
    for (let i = 0; i < 5; i += 1) await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 400 });

    await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 429, message: 'You can check up to 5 tickets a day' });
    expect(lookup).toHaveBeenCalledTimes(5);
    // Someone else still has all five.
    await expect(service.setTrain('user-2', 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 400 });
  });

  it('starts a new count on the next day in India', async () => {
    const { service, lookup } = trainSetup({ lookup: fails('NOT_FOUND') });
    for (let i = 0; i < 5; i += 1) await service.setTrain(USER_ID, 'trip-1', { pnr: PNR }).catch(() => undefined);
    await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 429 });

    jest.setSystemTime(new Date(NOW.getTime() + 24 * 3600_000));
    await expect(service.setTrain(USER_ID, 'trip-1', { pnr: PNR })).rejects.toMatchObject({ status: 400 });
    expect(lookup).toHaveBeenCalledTimes(6);
  });

  it('counts parallel lookups too: of 8 at once only 5 reach the provider', async () => {
    const { service, lookup } = trainSetup({ lookup: fails('BUSY') });

    const outcomes = await Promise.all(Array.from({ length: 8 }, () => service.setTrain(USER_ID, 'trip-1', { pnr: PNR }).catch((e) => e.status)));

    expect(outcomes.filter((status) => status === 429)).toHaveLength(3);
    expect(lookup).toHaveBeenCalledTimes(5);
  });

  it('clearTrain empties the four columns of my trip (also a closed one) and answers 404 for another person\'s trip', async () => {
    const mine = trainSetup({ trip: tripRow({ status: 'CLOSED', trainNumber: '12951' }) });
    await mine.service.clearTrain(USER_ID, 'trip-1');
    expect(mine.prisma.trip.update.mock.calls[0][0]).toEqual({ where: { id: 'trip-1' }, data: { trainNumber: null, trainName: null, trainDate: null, trainCoach: null } });

    const stranger = trainSetup({ trip: null });
    await expect(stranger.service.clearTrain(USER_ID, 'trip-1')).rejects.toMatchObject({ status: 404 });
  });

  it('logs an unexpected provider failure without its message', async () => {
    const { service } = trainSetup({ lookup: jest.fn().mockRejectedValue(new Error(`boom ${PNR}`)) });
    const logged: string[] = [];
    jest.spyOn(Logger.prototype, 'error').mockImplementation((...args: unknown[]) => void logged.push(args.map(String).join(' ')));

    await service.setTrain(USER_ID, 'trip-1', { pnr: PNR }).catch(() => undefined);

    expect(logged).toEqual(['Ticket lookup failed unexpectedly']);
  });

  it('trainCheck says whether a provider is set up', () => {
    expect(trainSetup().service.trainCheck()).toEqual({ enabled: true });
  });
});

describe('TripsService share links', () => {
  const TOKEN = 'A'.repeat(22);
  const MEMBER_ID = 'viewer-1';

  // `share` is what findFirst on TripShare answers; the card query and the like query are separate prisma calls.
  function shareSetup(opts: { share?: object | null; viewer?: object; admitted?: object | null; request?: object | null } = {}) {
    const base = setup(opts.viewer ?? completeUser({ id: MEMBER_ID, gender: 'MALE' }));
    const tripShare = { findFirst: jest.fn().mockResolvedValue(opts.share === undefined ? { sharedById: 'owner-1', trip: targetRow() } : opts.share) };
    const prisma = Object.assign(base.prisma, {
      tripShare,
      request: { findFirst: jest.fn().mockResolvedValue(opts.request === undefined ? null : opts.request) },
      trip: Object.assign(base.prisma.trip, { findFirst: jest.fn().mockResolvedValue(opts.admitted === undefined ? null : opts.admitted) }),
    });
    const service = new TripsService(prisma as never, base.storage as never, { emit: jest.fn() } as never, { notify: jest.fn() } as never, base.reviews as never, null);
    return { service, prisma, storage: base.storage };
  }
  const gone = expect.objectContaining({ status: 404, message: 'This link no longer works' });

  it('answers 404 for a token that is not 22 URL-safe characters before it touches the database', async () => {
    const { service, prisma } = shareSetup();

    for (const bad of ['', 'short', 'A'.repeat(23), `${'A'.repeat(21)}=`, `${'A'.repeat(21)}/`, 'a b'.padEnd(22, 'c')]) {
      await expect(service.sharedPublic(bad)).rejects.toEqual(gone);
      await expect(service.sharedForMember(MEMBER_ID, bad)).rejects.toEqual(gone);
    }
    expect(prisma.tripShare.findFirst).not.toHaveBeenCalled();
  });

  it('answers the same 404 for a token that matches no valid share', async () => {
    const { service } = shareSetup({ share: null });

    await expect(service.sharedPublic(TOKEN)).rejects.toEqual(gone);
    await expect(service.sharedForMember(MEMBER_ID, TOKEN)).rejects.toEqual(gone);
  });

  it('asks the database for an open, current trip whose owner is visible to the viewer; the public viewer is nobody', async () => {
    const { service, prisma } = shareSetup();

    await service.sharedPublic(TOKEN);

    expect(prisma.tripShare.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          token: TOKEN,
          sharedBy: { bannedAt: null, deletedAt: null },
          trip: expect.objectContaining({
            status: 'OPEN',
            dateTo: { gte: new Date('2026-12-12T00:00:00Z') },
            owner: expect.objectContaining({ bannedAt: null, deletedAt: null }),
          }),
        }),
      }),
    );
    expect(JSON.stringify(prisma.tripShare.findFirst.mock.calls[0][0].where)).toContain('00000000-0000-0000-0000-000000000000');
  });

  it('checks that a match sharer still has an ACCEPTED request, and answers 404 when not; the owner needs no request', async () => {
    const owner = shareSetup();
    await owner.service.sharedPublic(TOKEN);
    expect(owner.prisma.request.findFirst).not.toHaveBeenCalled();

    const ended = shareSetup({ share: { sharedById: 'matcher-1', trip: targetRow() }, request: null });
    await expect(ended.service.sharedPublic(TOKEN)).rejects.toEqual(gone);
    expect(ended.prisma.request.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { tripId: 'trip-t', fromUserId: 'matcher-1', status: 'ACCEPTED' } }));

    const live = shareSetup({ share: { sharedById: 'matcher-1', trip: targetRow() }, request: { id: 'req-1' } });
    await expect(live.service.sharedPublic(TOKEN)).resolves.toMatchObject({ destCity: { name: 'Manali' } });
  });

  it('public card: the deck card without the trip id, owner id, inCommon, distanceKm and sameTrain, and still with the photo', async () => {
    const { service, storage } = shareSetup();

    const card = await service.sharedPublic(TOKEN);

    expect(card).not.toHaveProperty('id');
    expect(card).not.toHaveProperty('inCommon');
    expect(card).not.toHaveProperty('distanceKm');
    expect(card).not.toHaveProperty('sameTrain');
    expect(card.owner).not.toHaveProperty('id');
    expect(card).toMatchObject({ destCity: { name: 'Manali' }, dateFrom: '2026-12-21', owner: { name: 'Meera', photoUrl: 'https://photo', bio: 'Hello' } });
    expect(storage.createViewUrl).toHaveBeenCalledWith('photos/o', '"e"');
    const text = JSON.stringify(card);
    expect(text).not.toContain('owner-1');
    expect(text).not.toContain('trip-t');
    expect(text).not.toContain('meera.travels');
    expect(text).not.toContain('+919999999999');
  });

  describe('like reason', () => {
    const womenOnly = () => targetRow({ lookingFor: 'WOMEN' });

    it('OK when the deck rule admits the viewer, and the item keeps its ids', async () => {
      const { service } = shareSetup({ admitted: { id: 'trip-t' } });

      const view = await service.sharedForMember(MEMBER_ID, TOKEN);

      expect(view.like).toBe('OK');
      expect(view.item).toMatchObject({ id: 'trip-t', inCommon: 0, distanceKm: null, sameTrain: null, owner: { id: 'owner-1' } });
    });

    it('runs the deck rule of a pretend trip to the same destination, for this trip only', async () => {
      const { service, prisma } = shareSetup({ admitted: { id: 'trip-t' } });

      await service.sharedForMember(MEMBER_ID, TOKEN);

      expect(prisma.trip.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'trip-t', status: 'OPEN', destCityId: 2 }) }));
    });

    it('OWN_TRIP comes before GENDER', async () => {
      const { service } = shareSetup({ viewer: completeUser({ id: 'owner-1', gender: 'MALE' }), share: { sharedById: 'owner-1', trip: womenOnly() } });

      expect((await service.sharedForMember('owner-1', TOKEN)).like).toBe('OWN_TRIP');
    });

    it('GENDER comes before NOT_AVAILABLE, for a Women-only trip and a Men-only trip', async () => {
      const man = shareSetup({ share: { sharedById: 'owner-1', trip: womenOnly() } });
      expect((await man.service.sharedForMember(MEMBER_ID, TOKEN)).like).toBe('GENDER');

      const woman = shareSetup({ viewer: completeUser({ id: MEMBER_ID, gender: 'FEMALE' }), share: { sharedById: 'owner-1', trip: targetRow({ lookingFor: 'MEN' }) } });
      expect((await woman.service.sharedForMember(MEMBER_ID, TOKEN)).like).toBe('GENDER');
    });

    it('NOT_AVAILABLE when the gender fits but the rule still refuses (already asked, block with a member)', async () => {
      const { service } = shareSetup({ share: { sharedById: 'owner-1', trip: womenOnly() }, viewer: completeUser({ id: MEMBER_ID, gender: 'FEMALE' }) });

      expect((await service.sharedForMember(MEMBER_ID, TOKEN)).like).toBe('NOT_AVAILABLE');
    });

    it('answers 403 without a complete profile', async () => {
      const { service } = shareSetup({ viewer: completeUser({ id: MEMBER_ID, photoKey: null }) });

      await expect(service.sharedForMember(MEMBER_ID, TOKEN)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
