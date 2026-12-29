import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PointDto, StartShareDto, ViewSharesQueryDto } from './dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

const ID = '11111111-1111-4111-8111-111111111111';

describe('StartShareDto', () => {
  it.each([1, 4, 8])('accepts %s hours', async (durationHours) => {
    expect(await errorsFor(StartShareDto, { audience: 'LINK', durationHours })).toEqual([]);
  });

  it.each([0, 2, 3, 12, '4', null, 4.5])('rejects %s hours: only 1, 4 and 8 are allowed', async (durationHours) => {
    expect(await errorsFor(StartShareDto, { audience: 'LINK', durationHours })).toEqual(['durationHours']);
  });

  it('takes the three audiences with their ids, and rejects another audience, a missing duration or an id that is not a UUID', async () => {
    expect(await errorsFor(StartShareDto, { audience: 'MATCH', requestId: ID, durationHours: 1 })).toEqual([]);
    expect(await errorsFor(StartShareDto, { audience: 'GROUP', tripId: ID, durationHours: 1 })).toEqual([]);
    expect(await errorsFor(StartShareDto, { audience: 'EVERYONE', durationHours: 1 })).toEqual(['audience']);
    expect(await errorsFor(StartShareDto, { audience: 'LINK' })).toEqual(['durationHours']);
    expect(await errorsFor(StartShareDto, { audience: 'MATCH', requestId: 'abc', durationHours: 1 })).toEqual(['requestId']);
    expect(await errorsFor(StartShareDto, { audience: 'MATCH', requestId: null, durationHours: 1 })).toEqual(['requestId']);
  });

  it('rejects unknown fields such as ownerId or expiresAt', async () => {
    expect(await errorsFor(StartShareDto, { audience: 'LINK', durationHours: 1, ownerId: 'x', expiresAt: 'y' })).toEqual(['expiresAt', 'ownerId']);
  });
});

describe('ViewSharesQueryDto', () => {
  it('takes requestId or tripId as UUIDs (the service requires exactly one)', async () => {
    expect(await errorsFor(ViewSharesQueryDto, {})).toEqual([]);
    expect(await errorsFor(ViewSharesQueryDto, { requestId: ID })).toEqual([]);
    expect(await errorsFor(ViewSharesQueryDto, { tripId: 'nope' })).toEqual(['tripId']);
    expect(await errorsFor(ViewSharesQueryDto, { userId: ID })).toEqual(['userId']);
  });
});

describe('PointDto', () => {
  const valid = { lat: 12.9716, lng: 77.5946, accuracyM: 20, at: '2026-12-29T10:42:00.000Z' };

  it('accepts a fix, and the edges of every range', async () => {
    expect(await errorsFor(PointDto, valid)).toEqual([]);
    expect(await errorsFor(PointDto, { ...valid, lat: 90, lng: 180, accuracyM: 10000 })).toEqual([]);
    expect(await errorsFor(PointDto, { ...valid, lat: -90, lng: -180, accuracyM: 0 })).toEqual([]);
  });

  it.each([
    ['lat', { lat: 90.0001 }],
    ['lat', { lat: -90.1 }],
    ['lat', { lat: '12.9' }],
    ['lat', { lat: null }],
    ['lat', { lat: Number.NaN }],
    ['lng', { lng: 181 }],
    ['lng', { lng: -180.5 }],
    ['accuracyM', { accuracyM: -0.1 }],
    ['accuracyM', { accuracyM: 10001 }],
    ['at', { at: 'yesterday' }],
    ['at', { at: 1767004920000 }],
  ])('rejects a bad %s: %j', async (field, override) => {
    expect(await errorsFor(PointDto, { ...valid, ...override })).toEqual([field]);
  });

  it('needs all four fields and rejects unknown ones', async () => {
    expect(await errorsFor(PointDto, { lat: 1, lng: 1 })).toEqual(['accuracyM', 'at']);
    expect(await errorsFor(PointDto, { ...valid, speed: 3 })).toEqual(['speed']);
  });
});
