import { createPnrClient } from './create-pnr-client';
import { PnrError } from './pnr-client';
import { FakePnrClient } from './fake-pnr-client';
import { RailRadarPnrClient } from './railradar-pnr-client';

describe('createPnrClient', () => {
  it.each([
    ['test, even with a key', { NODE_ENV: 'test', RAILRADAR_API_KEY: 'rg_abc' }, FakePnrClient],
    ['development without a key', { NODE_ENV: 'development' }, FakePnrClient],
    ['development with a key', { NODE_ENV: 'development', RAILRADAR_API_KEY: 'rg_abc' }, RailRadarPnrClient],
    ['production with a key', { NODE_ENV: 'production', RAILRADAR_API_KEY: 'rg_abc' }, RailRadarPnrClient],
    // Render's trial deploy runs with NODE_ENV=development: without a key it must not hand real users made-up trains.
    ['development on Render without a key', { NODE_ENV: 'development', RENDER: 'true' }, null],
    ['production without a key', { NODE_ENV: 'production' }, null],
  ])('%s', (_label, env, expected) => {
    const client = createPnrClient(env);

    if (expected === null) expect(client).toBeNull();
    else expect(client).toBeInstanceOf(expected);
  });
});

describe('FakePnrClient', () => {
  const fake = new FakePnrClient();
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const plusDays = (days: number) => new Date(new Date(`${today}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);

  it('answers train 12951, coach B4 and a journey date of today plus the last two digits, for any other first digit', async () => {
    expect(await fake.lookup('1234567805')).toEqual({ trainNumber: '12951', trainName: expect.any(String), journeyDate: plusDays(5), coach: 'B4', status: 'CONFIRMED' });
  });

  it.each([
    ['7', { status: 'WAITLISTED', coach: null }],
    ['6', { status: 'CANCELLED', coach: null }],
  ])('first digit %s gives %j', async (digit, expected) => {
    expect(await fake.lookup(`${digit}234567805`)).toEqual(expect.objectContaining(expected));
  });

  it.each([
    ['9', 'UNAVAILABLE'],
    ['8', 'NOT_FOUND'],
    ['5', 'BUSY'],
  ])('first digit %s fails with %s', async (digit, kind) => {
    const error = await fake.lookup(`${digit}234567805`).catch((e) => e);

    expect(error).toBeInstanceOf(PnrError);
    expect(error.kind).toBe(kind);
  });
});
