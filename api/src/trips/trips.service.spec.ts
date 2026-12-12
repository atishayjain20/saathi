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
  return { prisma, storage, service: new TripsService(prisma as never, storage as never) };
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

describe('TripsService.search', () => {
  const query = (overrides = {}) => ({
    sourceCityId: 1,
    destCityId: 2,
    dateFrom: '2026-12-20',
    dateTo: '2026-12-22',
    lookingFor: 'WOMEN' as const,
    page: 1,
    ...overrides,
  });
  const tripRow = (id: string) => ({
    id,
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
      dob: new Date('1990-06-15T00:00:00Z'),
      gender: 'FEMALE',
      homeCity: { id: 3, name: 'Delhi', state: 'Delhi' },
      languages: ['Hindi'],
      photoKey: 'photos/o',
      photoEtag: '"e"',
      verificationStatus: 'APPROVED',
    },
  });

  it('answers 403 when the searcher\'s profile is not complete', async () => {
    const { service, prisma } = setup(completeUser({ languages: [] }));
    await expect(service.search(USER_ID, query())).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.trip.findMany).not.toHaveBeenCalled();
  });

  it('builds the matching rule into the query', async () => {
    const { service, prisma } = setup(completeUser({ gender: 'FEMALE' }));

    await service.search(USER_ID, query({ page: 3 }));

    const args = prisma.trip.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({
      sourceCityId: 1,
      destCityId: 2,
      status: 'OPEN',
      ownerId: { not: USER_ID },
      dateFrom: { lte: new Date('2026-12-22T00:00:00Z') },
      lookingFor: { in: expect.arrayContaining(['ANY', 'WOMEN']) },
      // Banned, deleted and blocked (either direction) owners never show; the gender rule is unchanged.
      owner: {
        bannedAt: null,
        deletedAt: null,
        blocksMade: { none: { blockedId: USER_ID } },
        blocksReceived: { none: { blockerId: USER_ID } },
        gender: { in: ['FEMALE'] },
      },
    });
    expect(args.where.lookingFor.in).toHaveLength(2);
    // dateTo must reach both the searched start and today (IST), whichever is later.
    expect(args.where.dateTo).toEqual({ gte: new Date('2026-12-20T00:00:00Z') });
    expect(args.orderBy[0]).toEqual({ dateFrom: 'asc' });
    expect(args.skip).toBe(40);
    expect(args.take).toBe(21);
  });

  it('never searches the past: dateTo must be at least today (IST) even if the search starts earlier', async () => {
    const { service, prisma } = setup();
    await service.search(USER_ID, query({ dateFrom: '2026-12-01', dateTo: '2026-12-22' }));
    expect(prisma.trip.findMany.mock.calls[0][0].where.dateTo).toEqual({ gte: new Date('2026-12-12T00:00:00Z') });
  });

  it('returns 20 items and hasMore when a 21st row exists', async () => {
    const { service, prisma } = setup();
    prisma.trip.findMany.mockResolvedValue(Array.from({ length: 21 }, (_, i) => tripRow(`t${i}`)));

    const result = await service.search(USER_ID, query());

    expect(result.items).toHaveLength(20);
    expect(result).toMatchObject({ page: 1, hasMore: true });
  });

  it('shapes each item with the owner summary, a verified flag, and never a phone number', async () => {
    const { service, prisma, storage } = setup();
    prisma.trip.findMany.mockResolvedValue([tripRow('t1')]);

    const result = await service.search(USER_ID, query());

    expect(result.hasMore).toBe(false);
    expect(result.items[0]).toEqual({
      id: 't1',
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
        photoUrl: 'https://photo',
        verified: true,
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/phone|\+91/);
    expect(storage.createViewUrl).toHaveBeenCalledWith('photos/o', '"e"');
  });

  it('marks owners who are not approved as unverified', async () => {
    const { service, prisma } = setup();
    const row = tripRow('t1');
    row.owner.verificationStatus = 'PENDING';
    prisma.trip.findMany.mockResolvedValue([row]);
    expect((await service.search(USER_ID, query())).items[0].owner.verified).toBe(false);
  });
});
