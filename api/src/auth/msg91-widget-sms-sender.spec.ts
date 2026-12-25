import { Msg91WidgetSmsSender } from './msg91-widget-sms-sender';

const AUTH_KEY = 'secret-auth-key-123';
const CODE = '482913';

const jsonResponse = (body: unknown, status = 200) =>
  Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

function setup(fetchImpl: jest.Mock = jest.fn().mockImplementation(() => jsonResponse({ type: 'success', message: 'req-id-1' })), options = {}) {
  const sender = new Msg91WidgetSmsSender({ authKey: AUTH_KEY, widgetId: 'widget-1', fetch: fetchImpl as never, ...options });
  const logged: string[] = [];
  const capture = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) jest.spyOn(sender['logger'], level).mockImplementation(capture);
  return { sender, fetchImpl, logged };
}

const hang = () =>
  jest.fn().mockImplementation(
    (_url: string, init: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
  );

afterEach(() => jest.restoreAllMocks());

describe('Msg91WidgetSmsSender.sendOtp', () => {
  it('posts the widget id and the number (country code first, no plus) to Send OTP and returns the request id', async () => {
    const { sender, fetchImpl } = setup();

    const requestId = await sender.sendOtp('+919876543210');

    expect(requestId).toBe('req-id-1');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.msg91.com/api/v5/widget/sendOtp');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ authkey: AUTH_KEY, accept: 'application/json', 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ widgetId: 'widget-1', identifier: '919876543210' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('logs only the request id: no auth key, no phone number', async () => {
    const { sender, logged } = setup();

    await sender.sendOtp('+919876543210');

    expect(logged.join('\n')).toContain('req-id-1');
    expect(logged.join('\n')).not.toMatch(new RegExp(`${AUTH_KEY}|9876543210`));
  });

  it.each([
    ['a non-2xx status', () => jsonResponse({ type: 'error', message: 'Invalid request' }, 403)],
    ['a non-2xx status with a body that is not JSON', () => jsonResponse('<html>Bad gateway</html>', 502)],
    ['a 200 answer with type "error"', () => jsonResponse({ type: 'error', message: 'User not found !!!', code: 404 })],
    ['a success without a request id', () => jsonResponse({ type: 'success' })],
  ])('fails on %s, and the error and the logs hold no secrets', async (_label, answer) => {
    const { sender, logged } = setup(jest.fn().mockImplementation(answer));

    const error = await sender.sendOtp('+919876543210').catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(`${error.message}\n${logged.join('\n')}`).not.toMatch(new RegExp(`${AUTH_KEY}|9876543210`));
    expect(logged.length).toBeGreaterThan(0);
  });

  it('fails when the network call itself fails, without the key in the error', async () => {
    const { sender, logged } = setup(jest.fn().mockRejectedValue(new Error(`connect ECONNREFUSED ${AUTH_KEY}`)));

    const error = await sender.sendOtp('+919876543210').catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(`${error.message}\n${logged.join('\n')}`).not.toContain(AUTH_KEY);
  });

  it('gives up after the timeout when MSG91 does not answer', async () => {
    const { sender } = setup(hang(), { timeoutMs: 20 });

    const started = Date.now();
    await expect(sender.sendOtp('+919876543210')).rejects.toThrow(/timed out/i);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('uses a 10 second timeout by default', async () => {
    const spy = jest.spyOn(AbortSignal, 'timeout');
    const { sender } = setup();

    await sender.sendOtp('+919876543210');

    expect(spy).toHaveBeenCalledWith(10_000);
  });
});

describe('Msg91WidgetSmsSender.verifyOtp', () => {
  it('posts the widget id, request id and code to Verify OTP and answers true on success', async () => {
    const { sender, fetchImpl } = setup(jest.fn().mockImplementation(() => jsonResponse({ type: 'success', message: 'jwt-access-token' })));

    await expect(sender.verifyOtp('req-id-1', CODE)).resolves.toBe(true);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://api.msg91.com/api/v5/widget/verifyOtp');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ authkey: AUTH_KEY, accept: 'application/json', 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ widgetId: 'widget-1', reqId: 'req-id-1', otp: CODE });
  });

  it.each([
    ['a 200 answer with type "error" (wrong code)', () => jsonResponse({ type: 'error', message: 'otp not match', code: 703 })],
    ['a 200 answer with type "error" (expired)', () => jsonResponse({ type: 'error', message: 'otp expired', code: 702 })],
    ['a 4xx status', () => jsonResponse({ type: 'error', message: 'Invalid request' }, 400)],
    ['a 200 answer without type "success"', () => jsonResponse({})],
  ])('answers false on %s, and never logs the code or the key', async (_label, answer) => {
    const { sender, logged } = setup(jest.fn().mockImplementation(answer));

    await expect(sender.verifyOtp('req-id-1', CODE)).resolves.toBe(false);

    expect(logged.join('\n')).not.toMatch(new RegExp(`${CODE}|${AUTH_KEY}`));
  });

  it.each([
    ['a 5xx status', () => jsonResponse('<html>Bad gateway</html>', 502)],
    ['a network error', () => Promise.reject(new Error(`connect ECONNREFUSED ${AUTH_KEY}`))],
  ])('throws on %s, so the caller can tell "try again" from "wrong code"', async (_label, answer) => {
    const { sender, logged } = setup(jest.fn().mockImplementation(answer));

    const error = await sender.verifyOtp('req-id-1', CODE).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(`${error.message}\n${logged.join('\n')}`).not.toMatch(new RegExp(`${CODE}|${AUTH_KEY}`));
  });

  it('throws after the timeout when MSG91 does not answer', async () => {
    const { sender } = setup(hang(), { timeoutMs: 20 });

    await expect(sender.verifyOtp('req-id-1', CODE)).rejects.toThrow(/timed out/i);
  });
});
