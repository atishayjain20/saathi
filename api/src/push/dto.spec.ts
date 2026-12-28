import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterPushDto, UnregisterPushDto } from './dto';

async function errorsFor<T extends object>(cls: new () => T, body: object) {
  const errors = await validate(plainToInstance(cls, body), { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((e) => e.property).sort();
}

const web = (endpoint: string, overrides = {}) => ({ kind: 'WEB', endpoint, p256dh: 'BNc_-abc123', auth: 'tBHI-tbH_9', ...overrides });

describe('RegisterPushDto, kind WEB', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/x',
    'https://web.push.apple.com/x',
    'https://updates.push.services.mozilla.com/x',
    'https://push.services.mozilla.com/x',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
  ])('accepts the push service %s', async (endpoint) => {
    expect(await errorsFor(RegisterPushDto, web(endpoint))).toEqual([]);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/x',
    'https://169.254.169.254/latest/meta-data',
    'https://evil.example/x',
    'https://fcm.googleapis.com.evil.example/x',
    'https://evilfcm.googleapis.com/x',
    'https://localhost/x',
    'not a url',
    'https://user@evil.example/x',
    'https://fcm.googleapis.com:8443/fcm/send/x',
  ])('rejects %s, so the server never posts to an arbitrary host', async (endpoint) => {
    expect(await errorsFor(RegisterPushDto, web(endpoint))).toEqual(['endpoint']);
  });

  it('rejects an endpoint over 1000 characters', async () => {
    expect(await errorsFor(RegisterPushDto, web(`https://fcm.googleapis.com/${'a'.repeat(1000)}`))).toEqual(['endpoint']);
  });

  it('requires p256dh and auth as base64url of at most 200 characters', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/x';
    expect(await errorsFor(RegisterPushDto, { kind: 'WEB', endpoint })).toEqual(['auth', 'p256dh']);
    expect(await errorsFor(RegisterPushDto, web(endpoint, { p256dh: 'has space', auth: 'a'.repeat(201) }))).toEqual(['auth', 'p256dh']);
  });
});

describe('RegisterPushDto, kind FCM', () => {
  const token = 'dGhpcy1pcy1hLWZha2UtZmNtLXRva2Vu:APA91bFake_token-123';

  it('accepts a registration token without keys', async () => {
    expect(await errorsFor(RegisterPushDto, { kind: 'FCM', endpoint: token })).toEqual([]);
  });

  it('rejects keys, a URL, a short token and an unknown kind', async () => {
    expect(await errorsFor(RegisterPushDto, { kind: 'FCM', endpoint: token, p256dh: 'abc', auth: 'def' })).toEqual(['auth', 'p256dh']);
    expect(await errorsFor(RegisterPushDto, { kind: 'FCM', endpoint: 'https://fcm.googleapis.com/x' })).toEqual(['endpoint']);
    expect(await errorsFor(RegisterPushDto, { kind: 'FCM', endpoint: 'short' })).toEqual(['endpoint']);
    expect((await errorsFor(RegisterPushDto, { kind: 'SMS', endpoint: token })).includes('kind')).toBe(true);
  });

  it('rejects unknown fields', async () => {
    expect(await errorsFor(RegisterPushDto, { kind: 'FCM', endpoint: token, userId: 'x' })).toEqual(['userId']);
  });
});

describe('UnregisterPushDto', () => {
  it('needs an endpoint of at most 1000 characters', async () => {
    expect(await errorsFor(UnregisterPushDto, { endpoint: 'anything' })).toEqual([]);
    expect(await errorsFor(UnregisterPushDto, {})).toEqual(['endpoint']);
    expect(await errorsFor(UnregisterPushDto, { endpoint: 'a'.repeat(1001) })).toEqual(['endpoint']);
  });
});
