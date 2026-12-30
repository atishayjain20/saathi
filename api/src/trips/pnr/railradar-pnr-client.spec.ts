import { PnrError } from './pnr-client';
import { RailRadarPnrClient } from './railradar-pnr-client';

const API_KEY = 'rg_test_key_abc123';
const PNR = '1234567890';

// The example answer of https://railradar.in/docs/pnr-status (a booking that shows a berth before the chart is made).
const docsSample = {
  success: true,
  data: {
    pnrNumber: PNR,
    train: {
      number: '12951',
      name: 'Mumbai Central - New Delhi Rajdhani Express',
      source: { code: 'MMCT', name: 'Mumbai Central' },
      destination: { code: 'NDLS', name: 'New Delhi' },
      boardingPoint: { code: 'MMCT', name: 'Mumbai Central' },
      reservationUpto: { code: 'NDLS', name: 'New Delhi' },
    },
    journey: { date: '2027-01-01', class: '3A', quota: 'GN', bookingFare: '1447' },
    charting: { isPrepared: false, status: 'Chart Not Prepared', chartUrl: 'https://www.irctc.co.in/online-charts/' },
    passengers: [
      {
        passengerNumber: 1,
        bookingStatus: 'WL/14/GN',
        currentStatus: 'CNF',
        coach: 'B4',
        berthNumber: 58,
        berthCode: 'LB',
        coachPosition: '12',
        isConfirmed: true,
        isRAC: false,
        isWaitlisted: false,
        isCancelled: false,
      },
    ],
  },
  meta: { traceId: '550e8400-e29b-41d4-a716-446655440000', timestamp: '2026-12-31T14:02:30+05:30', executionTime: 51, source: 'prs' },
};

const passenger = (overrides = {}) => ({ ...docsSample.data.passengers[0], ...overrides });
const withPassengers = (passengers: object[]) => ({ ...docsSample, data: { ...docsSample.data, passengers } });
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers }));

function setup(fetchImpl: jest.Mock = jest.fn().mockImplementation(() => answer(docsSample)), options = {}) {
  const client = new RailRadarPnrClient({ apiKey: API_KEY, fetch: fetchImpl as never, ...options });
  const logged: string[] = [];
  const capture = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) jest.spyOn(client['logger'], level).mockImplementation(capture);
  return { client, fetchImpl, logged };
}

const kindOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e) => e);
  expect(error).toBeInstanceOf(PnrError);
  return (error as PnrError).kind;
};

afterEach(() => jest.restoreAllMocks());

describe('RailRadarPnrClient.lookup', () => {
  it('maps the docs sample to a ticket with train, date and coach', async () => {
    const { client } = setup();

    expect(await client.lookup(PNR)).toEqual({
      trainNumber: '12951',
      trainName: 'Mumbai Central - New Delhi Rajdhani Express',
      journeyDate: '2027-01-01',
      coach: 'B4',
      status: 'CONFIRMED',
    });
  });

  it('sends one GET with the Bearer key and a timeout signal', async () => {
    const { client, fetchImpl } = setup();

    await client.lookup(PNR);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://api.railradar.in/v1/pnr/${PNR}`);
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual(expect.objectContaining({ Authorization: `Bearer ${API_KEY}` }));
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('takes the first passenger who is not cancelled, and keeps the coach only when that passenger is confirmed', async () => {
    const cancelledFirst = withPassengers([passenger({ isCancelled: true, isConfirmed: false, coach: 'A1' }), passenger({ coach: 'S7' })]);
    expect((await setup(jest.fn().mockImplementation(() => answer(cancelledFirst))).client.lookup(PNR)).coach).toBe('S7');

    const waitlisted = withPassengers([passenger({ isConfirmed: false, isWaitlisted: true, coach: null })]);
    expect(await setup(jest.fn().mockImplementation(() => answer(waitlisted))).client.lookup(PNR)).toEqual(expect.objectContaining({ status: 'WAITLISTED', coach: null }));

    const rac = withPassengers([passenger({ isConfirmed: false, isRAC: true, coach: 'S2' })]);
    expect(await setup(jest.fn().mockImplementation(() => answer(rac))).client.lookup(PNR)).toEqual(expect.objectContaining({ status: 'RAC', coach: null }));
  });

  it('reports CANCELLED, with no coach, when every passenger is cancelled', async () => {
    const all = withPassengers([passenger({ isCancelled: true, isConfirmed: false }), passenger({ isCancelled: true, isConfirmed: false })]);

    const ticket = await setup(jest.fn().mockImplementation(() => answer(all))).client.lookup(PNR);

    expect(ticket).toEqual(expect.objectContaining({ status: 'CANCELLED', coach: null }));
  });

  it.each([
    ['400', 400, 'NOT_FOUND'],
    ['404', 404, 'NOT_FOUND'],
    ['422', 422, 'NOT_FOUND'],
    ['429', 429, 'BUSY'],
    ['401', 401, 'UNAVAILABLE'],
    ['403', 403, 'UNAVAILABLE'],
    ['500', 500, 'UNAVAILABLE'],
    ['503', 503, 'UNAVAILABLE'],
  ])('maps HTTP %s to %s', async (_label, status, kind) => {
    const { client } = setup(jest.fn().mockImplementation(() => answer({ success: false, error: { message: `PNR ${PNR} not found` } }, status)));

    expect(await kindOf(client.lookup(PNR))).toBe(kind);
  });

  it.each([
    ['a body that is not JSON', () => answer('<html>oops</html>')],
    ['success false', () => answer({ ...docsSample, success: false })],
    ['no train', () => answer({ success: true, data: { ...docsSample.data, train: undefined } })],
    ['a train number that is not plain', () => answer({ ...docsSample, data: { ...docsSample.data, train: { ...docsSample.data.train, number: '12 951; DROP' } } })],
    ['a date that is not a date', () => answer({ ...docsSample, data: { ...docsSample.data, journey: { date: '2027-13-45' } } })],
    ['no passengers', () => answer(withPassengers([]))],
    ['a passenger with no known status', () => answer(withPassengers([passenger({ isConfirmed: false })]))],
  ])('treats %s as UNAVAILABLE', async (_label, response) => {
    const { client } = setup(jest.fn().mockImplementation(response));

    expect(await kindOf(client.lookup(PNR))).toBe('UNAVAILABLE');
  });

  it('treats a network failure as UNAVAILABLE and a timeout as UNAVAILABLE', async () => {
    const network = setup(jest.fn().mockRejectedValue(new TypeError(`fetch failed for /v1/pnr/${PNR}`)));
    expect(await kindOf(network.client.lookup(PNR))).toBe('UNAVAILABLE');

    const timeout = setup(jest.fn().mockRejectedValue(Object.assign(new Error(`timed out for ${PNR}`), { name: 'TimeoutError' })));
    expect(await kindOf(timeout.client.lookup(PNR))).toBe('UNAVAILABLE');
  });

  it('really aborts a hanging request after the timeout', async () => {
    const hanging = jest.fn().mockImplementation(
      (_url: string, init: { signal: AbortSignal }) => new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
    );
    const { client } = setup(hanging, { timeoutMs: 20 });

    expect(await kindOf(client.lookup(PNR))).toBe('UNAVAILABLE');
  });

  it('rejects anything but ten digits before any request is made, so nothing can change the path', async () => {
    const { client, fetchImpl } = setup();

    expect(await kindOf(client.lookup('../../x'))).toBe('NOT_FOUND');
    expect(await kindOf(client.lookup('12345'))).toBe('NOT_FOUND');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('warns about the monthly quota when under 50 requests are left, and not otherwise', async () => {
    const low = setup(jest.fn().mockImplementation(() => answer(docsSample, 200, { 'X-RateLimit-Remaining-Month': '49' })));
    await low.client.lookup(PNR);
    expect(low.logged.join('\n')).toContain('quota left < 50');

    const fine = setup(jest.fn().mockImplementation(() => answer(docsSample, 200, { 'X-RateLimit-Remaining-Month': '300' })));
    await fine.client.lookup(PNR);
    expect(fine.logged).toEqual([]);
  });

  it.each([
    ['a success', () => answer(docsSample, 200, { 'X-RateLimit-Remaining-Month': '3' })],
    ['a not-found answer that echoes the number', () => answer({ error: `PNR ${PNR} not found`, path: `/v1/pnr/${PNR}` }, 404)],
    ['a rejected key', () => answer({ error: `bad key ${API_KEY}` }, 401)],
    ['a server error', () => answer(`upstream failed for /v1/pnr/${PNR}`, 502)],
    ['a network error that names the url', () => Promise.reject(new TypeError(`fetch failed https://api.railradar.in/v1/pnr/${PNR}`))],
  ])('never puts the PNR or the key in a log line or an error: %s', async (_label, response) => {
    const { client, logged } = setup(jest.fn().mockImplementation(response));

    const outcome = await client.lookup(PNR).catch((e) => e);

    const everything = `${outcome instanceof Error ? `${outcome.message}\n${outcome.stack}\n${JSON.stringify(outcome)}` : ''}\n${logged.join('\n')}`;
    expect(everything).not.toContain(PNR);
    expect(everything).not.toContain(API_KEY);
    expect(everything).not.toContain('/v1/pnr');
  });
});
