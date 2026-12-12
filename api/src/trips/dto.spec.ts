import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTripDto, SearchTripsDto } from './dto';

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

describe('SearchTripsDto (query strings arrive as text)', () => {
  const valid = { sourceCityId: '1', destCityId: '2', dateFrom: '2027-01-10', dateTo: '2027-01-12' };

  it('accepts text numbers, and defaults lookingFor and page', async () => {
    const dto = plainToInstance(SearchTripsDto, valid);
    expect(await validate(dto)).toEqual([]);
    expect(dto).toMatchObject({ sourceCityId: 1, destCityId: 2, lookingFor: 'ANY', page: 1 });
  });

  it('rejects a missing city or date, an unknown lookingFor and a page below 1', async () => {
    expect(await errorsFor(SearchTripsDto, { ...valid, sourceCityId: undefined })).toEqual(['sourceCityId']);
    expect(await errorsFor(SearchTripsDto, { ...valid, dateTo: undefined })).toEqual(['dateTo']);
    expect(await errorsFor(SearchTripsDto, { ...valid, lookingFor: 'ALL' })).toEqual(['lookingFor']);
    expect(await errorsFor(SearchTripsDto, { ...valid, page: '0' })).toEqual(['page']);
    expect(await errorsFor(SearchTripsDto, { ...valid, page: '1000' })).toEqual([]);
    expect(await errorsFor(SearchTripsDto, { ...valid, page: '1001' })).toEqual(['page']);
  });
});
