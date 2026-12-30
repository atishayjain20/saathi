import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTripDto, DeckQueryDto, SwipeDto, TrainTicketDto } from './dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

describe('CreateTripDto', () => {
  const valid = { sourceCityId: 1, destCityId: 2, dateFrom: '2027-01-10', dateTo: '2027-01-12', mode: 'TRAIN', lookingFor: 'WOMEN' };

  it('accepts a valid trip with and without a note', async () => {
    expect(await errorsFor(CreateTripDto, valid)).toEqual([]);
    expect(await errorsFor(CreateTripDto, { ...valid, note: 'n'.repeat(500) })).toEqual([]);
  });

  it('takes an optional dateFlex of FIXED, WEEKENDS or ANYTIME', async () => {
    for (const dateFlex of ['FIXED', 'WEEKENDS', 'ANYTIME']) expect(await errorsFor(CreateTripDto, { ...valid, dateFlex })).toEqual([]);
    expect(await errorsFor(CreateTripDto, { ...valid, dateFlex: 'SOMETIME' })).toEqual(['dateFlex']);
    expect(await errorsFor(CreateTripDto, { ...valid, dateFlex: null })).toEqual(['dateFlex']);
  });

  it('takes an optional includeNearby that must be a real boolean', async () => {
    for (const includeNearby of [true, false]) expect(await errorsFor(CreateTripDto, { ...valid, includeNearby })).toEqual([]);
    for (const includeNearby of ['true', 'false', 1, 0, null]) expect(await errorsFor(CreateTripDto, { ...valid, includeNearby })).toEqual(['includeNearby']);
  });

  it.each([
    ['mode', { mode: 'TAXI' }],
    ['lookingFor', { lookingFor: 'PEOPLE' }],
    ['dateFrom', { dateFrom: '2027-02-30' }],
    ['dateTo', { dateTo: '12/01/2027' }],
    ['sourceCityId', { sourceCityId: 'jaipur' }],
    ['destCityId', { destCityId: 0 }],
    ['note', { note: 'n'.repeat(501) }],
  ])('rejects a bad %s', async (field, override) => {
    expect(await errorsFor(CreateTripDto, { ...valid, ...override })).toEqual([field]);
  });

  it('rejects unknown fields such as status or ownerId', async () => {
    expect(await errorsFor(CreateTripDto, { ...valid, status: 'CLOSED', ownerId: 'x' })).toEqual(['ownerId', 'status']);
  });
});

describe('DeckQueryDto', () => {
  it('takes an optional trip id as the cursor', async () => {
    expect(await errorsFor(DeckQueryDto, {})).toEqual([]);
    expect(await errorsFor(DeckQueryDto, { after: '11111111-1111-4111-8111-111111111111' })).toEqual([]);
    expect(await errorsFor(DeckQueryDto, { after: 'not-a-uuid' })).toEqual(['after']);
    expect(await errorsFor(DeckQueryDto, { page: '2' })).toEqual(['page']);
  });

  it('takes an optional sameTrain that is only ever "true"', async () => {
    expect(await errorsFor(DeckQueryDto, { sameTrain: 'true' })).toEqual([]);
    for (const sameTrain of ['false', '1', 'yes', true]) expect(await errorsFor(DeckQueryDto, { sameTrain })).toEqual(['sameTrain']);
  });
});

describe('TrainTicketDto', () => {
  it('needs a PNR of exactly ten digits, trimmed, and nothing else', async () => {
    expect(await errorsFor(TrainTicketDto, { pnr: '1234567890' })).toEqual([]);
    expect(await errorsFor(TrainTicketDto, { pnr: ' 1234567890 ' })).toEqual([]);
    for (const pnr of ['123456789', '12345678901', '12345abcde', '1234 567890', 1234567890, null]) expect(await errorsFor(TrainTicketDto, { pnr })).toEqual(['pnr']);
    expect(await errorsFor(TrainTicketDto, {})).toEqual(['pnr']);
    expect(await errorsFor(TrainTicketDto, { pnr: '1234567890', note: 'x' })).toEqual(['note']);
  });

  it('never repeats the value in its messages', async () => {
    const errors = await validate(plainToInstance(TrainTicketDto, { pnr: '12345abcde' }), { whitelist: true, forbidNonWhitelisted: true });

    expect(JSON.stringify(errors.map((e) => e.constraints))).toBe('[{"matches":"PNR must be 10 digits"}]');
  });
});

describe('SwipeDto', () => {
  const valid = { targetTripId: '11111111-1111-4111-8111-111111111111', action: 'LIKE' };

  it('needs a trip id and LIKE or PASS, nothing else', async () => {
    expect(await errorsFor(SwipeDto, valid)).toEqual([]);
    expect(await errorsFor(SwipeDto, { ...valid, action: 'PASS' })).toEqual([]);
    expect(await errorsFor(SwipeDto, { ...valid, action: 'MAYBE' })).toEqual(['action']);
    expect(await errorsFor(SwipeDto, { ...valid, targetTripId: 'x' })).toEqual(['targetTripId']);
    expect(await errorsFor(SwipeDto, { action: 'LIKE' })).toEqual(['targetTripId']);
    expect(await errorsFor(SwipeDto, { ...valid, ownerId: 'x' })).toEqual(['ownerId']);
  });
});
