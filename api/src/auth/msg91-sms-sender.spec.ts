import { Msg91SmsSender } from './msg91-sms-sender';

const AUTH_KEY = 'secret-auth-key-123';
const CODE = '482913';

const jsonResponse = (body: unknown, status = 200) =>
  Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

function setup(fetchImpl: jest.Mock = jest.fn().mockImplementation(() => jsonResponse({ type: 'success', message: 'req-id-1' })), options = {}) {
  const sender = new Msg91SmsSender({ authKey: AUTH_KEY, templateId: 'tpl-1', otpVar: 'OTP', fetch: fetchImpl as never, ...options });
  const logged: string[] = [];
  const capture = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
  for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) jest.spyOn(sender['logger'], level).mockImplementation(capture);
  return { sender, fetchImpl, logged };
}

afterEach(() => jest.restoreAllMocks());

describe('Msg91SmsSender.sendOtp', () => {
  it('posts the template and the code to the v5 flow endpoint, the number without the plus', async () => {
    const { sender, fetchImpl } = setup();

    await sender.sendOtp('+919876543210', CODE);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://control.msg91.com/api/v5/flow');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ authkey: AUTH_KEY, accept: 'application/json', 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ template_id: 'tpl-1', short_url: '0', recipients: [{ mobiles: '919876543210', OTP: CODE }] });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('uses the configured variable name for the code', async () => {
    const { sender, fetchImpl } = setup(undefined, { otpVar: 'VAR1' });

    await sender.sendOtp('+919876543210', CODE);

    expect(JSON.parse(fetchImpl.mock.calls[0][1].body).recipients).toEqual([{ mobiles: '919876543210', VAR1: CODE }]);
  });

  it('logs only the MSG91 request id on success: no code, no auth key, no phone number', async () => {
    const { sender, logged } = setup();

    await sender.sendOtp('+919876543210', CODE);

    expect(logged.join('\n')).toContain('req-id-1');
    expect(logged.join('\n')).not.toMatch(new RegExp(`${CODE}|${AUTH_KEY}|9876543210`));
  });

  it.each([
    ['a non-2xx status', () => jsonResponse({ type: 'error', message: 'authentication failure' }, 401)],
    ['a non-2xx status with a body that is not JSON', () => jsonResponse('<html>Bad gateway</html>', 502)],
    ['a 200 answer with type "error"', () => jsonResponse({ type: 'error', message: 'template id missing' })],
  ])('fails on %s, and the error and the logs hold no secrets', async (_label, answer) => {
    const { sender, logged } = setup(jest.fn().mockImplementation(answer));

    const error = await sender.sendOtp('+919876543210', CODE).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    const everything = `${error.message}\n${logged.join('\n')}`;
    expect(everything).not.toMatch(new RegExp(`${CODE}|${AUTH_KEY}|9876543210`));
    expect(logged.length).toBeGreaterThan(0);
  });

  it('fails when the network call itself fails', async () => {
    const { sender, logged } = setup(jest.fn().mockRejectedValue(new Error(`connect ECONNREFUSED ${AUTH_KEY}`)));

    const error = await sender.sendOtp('+919876543210', CODE).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(`${error.message}\n${logged.join('\n')}`).not.toContain(AUTH_KEY);
  });

  it('gives up after the timeout when MSG91 does not answer', async () => {
    const hang = jest.fn().mockImplementation(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))),
    );
    const { sender } = setup(hang, { timeoutMs: 20 });

    const started = Date.now();
    await expect(sender.sendOtp('+919876543210', CODE)).rejects.toThrow(/timed out|timeout|abort/i);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('uses a 10 second timeout by default', async () => {
    const spy = jest.spyOn(AbortSignal, 'timeout');
    const { sender } = setup();

    await sender.sendOtp('+919876543210', CODE);

    expect(spy).toHaveBeenCalledWith(10_000);
  });
});
