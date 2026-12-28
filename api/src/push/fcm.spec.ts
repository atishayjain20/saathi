import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync } from 'node:crypto';
import { FcmSender, parseServiceAccount } from './fcm';

// Throwaway key, made fresh for each run. No real credentials are used anywhere.
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const ACCOUNT = { project_id: 'saathi-test', client_email: 'push@saathi-test.iam.gserviceaccount.com', private_key: privateKey };
const PUSH = { title: 'New match on Saathi', body: 'You matched with Asha. Say hello!', url: 'chat/r1', tag: 'match-r1' };
const TOKEN = 'device-token-aaaaaaaaaaaaaaaaaaaa';

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const oauth = (expiresIn = 3600) => json(200, { access_token: 'ya29.test', expires_in: expiresIn });

let fetchMock: jest.Mock;
beforeEach(() => {
  fetchMock = jest.fn();
  global.fetch = fetchMock as never;
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

// Calls to one host, in order.
const callsTo = (host: string) => fetchMock.mock.calls.filter(([url]) => String(url).startsWith(host));

describe('parseServiceAccount', () => {
  it('accepts the key file as JSON and returns the three fields', () => {
    expect(parseServiceAccount(JSON.stringify({ ...ACCOUNT, type: 'service_account' }))).toEqual(ACCOUNT);
  });

  it.each([
    ['not json', 'nope'],
    ['an array', '[]'],
    ['a missing project_id', JSON.stringify({ ...ACCOUNT, project_id: undefined })],
    ['a missing client_email', JSON.stringify({ ...ACCOUNT, client_email: '' })],
    ['a missing private_key', JSON.stringify({ ...ACCOUNT, private_key: undefined })],
    ['a private_key that is not a key', JSON.stringify({ ...ACCOUNT, private_key: 'abc' })],
  ])('returns null for %s', (_name, value) => {
    expect(parseServiceAccount(value)).toBeNull();
  });
});

describe('FcmSender.send', () => {
  const sender = () => new FcmSender(ACCOUNT);

  it('signs a short-lived RS256 JWT, exchanges it for an access token and sends the message with the privacy-limited payload', async () => {
    fetchMock.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(json(200, { name: 'projects/saathi-test/messages/1' }));

    await expect(sender().send(TOKEN, PUSH)).resolves.toBe('sent');

    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    const form = new URLSearchParams(String(tokenInit.body));
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const claims = new JwtService().verify(form.get('assertion')!, { publicKey, algorithms: ['RS256'] });
    expect(claims).toMatchObject({ iss: ACCOUNT.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token' });
    expect(claims.exp - claims.iat).toBe(3600);

    const [sendUrl, sendInit] = fetchMock.mock.calls[1];
    expect(sendUrl).toBe('https://fcm.googleapis.com/v1/projects/saathi-test/messages:send');
    expect(sendInit.headers.authorization).toBe('Bearer ya29.test');
    expect(JSON.parse(sendInit.body)).toEqual({
      message: {
        token: TOKEN,
        notification: { title: PUSH.title, body: PUSH.body },
        data: { url: PUSH.url },
        android: { priority: 'HIGH', ttl: '86400s', notification: { tag: PUSH.tag, channel_id: 'saathi' } },
      },
    });
    expect(tokenInit.signal).toBeInstanceOf(AbortSignal);
    expect(sendInit.signal).toBeInstanceOf(AbortSignal);
  });

  it('reuses the access token until shortly before it expires, then asks for a new one', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    fetchMock.mockImplementation(async (url: string) => (url.includes('oauth2') ? oauth(3600) : json(200)));
    const fcm = sender();

    await fcm.send(TOKEN, PUSH);
    await fcm.send(TOKEN, PUSH);
    expect(callsTo('https://oauth2.googleapis.com')).toHaveLength(1);

    now.mockReturnValue(1_000_000 + 3600_000 - 61_000);
    await fcm.send(TOKEN, PUSH);
    expect(callsTo('https://oauth2.googleapis.com')).toHaveLength(1);

    now.mockReturnValue(1_000_000 + 3600_000 - 59_000);
    await fcm.send(TOKEN, PUSH);
    expect(callsTo('https://oauth2.googleapis.com')).toHaveLength(2);
  });

  it('drops the cached token after a 401 so the next send signs in again', async () => {
    fetchMock.mockImplementation(async (url: string) => (url.includes('oauth2') ? oauth() : json(401, { error: { status: 'UNAUTHENTICATED' } })));
    const fcm = sender();

    await expect(fcm.send(TOKEN, PUSH)).resolves.toBe('failed');
    await fcm.send(TOKEN, PUSH);

    expect(callsTo('https://oauth2.googleapis.com')).toHaveLength(2);
  });

  it.each([
    ['404', json(404, { error: { code: 404, status: 'NOT_FOUND' } })],
    ['UNREGISTERED in the error details', json(404, { error: { status: 'NOT_FOUND', details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } })],
    ['INVALID_ARGUMENT that names the token field', json(400, { error: { status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.token', description: 'invalid' }] }] } })],
  ])('reports gone for %s', async (_name, response) => {
    fetchMock.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(response);
    await expect(sender().send(TOKEN, PUSH)).resolves.toBe('gone');
  });

  it.each([
    ['a plain 400 INVALID_ARGUMENT (it can be our payload)', json(400, { error: { status: 'INVALID_ARGUMENT' } })],
    ['INVALID_ARGUMENT about another field', json(400, { error: { status: 'INVALID_ARGUMENT', details: [{ '@type': 'type.googleapis.com/google.rpc.BadRequest', fieldViolations: [{ field: 'message.android.ttl' }] }] } })],
    ['a 500', json(500, { error: { status: 'INTERNAL' } })],
    ['a 429', json(429, { error: { status: 'RESOURCE_EXHAUSTED' } })],
    ['a body that is not JSON', new Response('<html>bad gateway</html>', { status: 502 })],
  ])('reports failed for %s', async (_name, response) => {
    fetchMock.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(response);
    await expect(sender().send(TOKEN, PUSH)).resolves.toBe('failed');
  });

  it('reports failed, without throwing, when the token exchange is refused, times out, or the key cannot sign', async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant' }));
    await expect(sender().send(TOKEN, PUSH)).resolves.toBe('failed');

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await expect(sender().send(TOKEN, PUSH)).resolves.toBe('failed');

    await expect(new FcmSender({ ...ACCOUNT, private_key: 'not a key' }).send(TOKEN, PUSH)).resolves.toBe('failed');
    expect(callsTo('https://fcm.googleapis.com')).toHaveLength(0);
  });

  it('reports failed when the send itself times out', async () => {
    fetchMock.mockResolvedValueOnce(oauth()).mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
    await expect(sender().send(TOKEN, PUSH)).resolves.toBe('failed');
  });

  it('logs status and error code only, never the token, the key or the message', async () => {
    fetchMock.mockResolvedValueOnce(oauth()).mockResolvedValueOnce(json(500, { error: { status: 'INTERNAL', message: `bad ${TOKEN}` } }));
    await sender().send(TOKEN, PUSH);
    fetchMock.mockResolvedValueOnce(json(400, { error: 'invalid_grant', error_description: privateKey }));
    await new FcmSender(ACCOUNT).send(TOKEN, PUSH);

    const logged = (Logger.prototype.warn as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('500');
    expect(logged).toContain('INTERNAL');
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain('BEGIN PRIVATE KEY');
    expect(logged).not.toContain(PUSH.body);
  });
});
