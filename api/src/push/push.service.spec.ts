import { Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PushService } from './push.service';

jest.mock('web-push', () => ({ ...jest.requireActual('web-push'), sendNotification: jest.fn() }));

const sendNotification = webpush.sendNotification as jest.Mock;
// Throwaway keys, made fresh for each run.
const keys = webpush.generateVAPIDKeys();
const VAPID = { VAPID_PUBLIC_KEY: keys.publicKey, VAPID_PRIVATE_KEY: keys.privateKey, VAPID_SUBJECT: 'mailto:dev@example.com' };

const PUSH = { title: 'T', body: 'B', url: 'chat/r1', tag: 'chat-r1' };
const row = (id: string, overrides = {}) => ({ id, userId: 'u1', kind: 'WEB', endpoint: `https://fcm.googleapis.com/${id}`, p256dh: 'p', auth: 'a', ...overrides });

function setup(env: Record<string, string> = VAPID) {
  const prisma = {
    pushSubscription: {
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      upsert: jest.fn().mockResolvedValue({}),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const config = { get: (key: string) => env[key] };
  return { prisma, service: new PushService(prisma as never, config as never) };
}

beforeEach(() => {
  sendNotification.mockReset().mockResolvedValue({ statusCode: 201 });
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('PushService.config', () => {
  it('gives the public key when VAPID is set, nulls when not, and never the private key', () => {
    expect(setup().service.config()).toEqual({ webPushKey: keys.publicKey, fcm: false });
    expect(setup({}).service.config()).toEqual({ webPushKey: null, fcm: false });
    expect(JSON.stringify(setup().service.config())).not.toContain(keys.privateKey);
  });

  it('treats empty variables (docker compose passes "") as not set', () => {
    expect(setup({ VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '' }).service.config().webPushKey).toBeNull();
  });
});

describe('PushService.deliver', () => {
  it('does nothing, not even a query, when nothing is configured', async () => {
    const { service, prisma } = setup({});
    await service.deliver(['u1'], PUSH);
    expect(prisma.pushSubscription.findMany).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('looks up only live subscriptions of unbanned, undeleted users', async () => {
    const { service, prisma } = setup();
    await service.deliver(['u1', 'u2'], PUSH);
    expect(prisma.pushSubscription.findMany).toHaveBeenCalledWith({
      where: { userId: { in: ['u1', 'u2'] }, user: { bannedAt: null, deletedAt: null } },
    });
  });

  it('sends the payload as JSON to each web subscription with the VAPID details, a one-day TTL and a 5 s timeout', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([row('a'), row('b')]);

    await service.deliver(['u1'], PUSH);

    expect(sendNotification).toHaveBeenCalledTimes(2);
    const [subscription, payload, options] = sendNotification.mock.calls[0];
    expect(subscription).toEqual({ endpoint: 'https://fcm.googleapis.com/a', keys: { p256dh: 'p', auth: 'a' } });
    expect(JSON.parse(payload)).toEqual(PUSH);
    expect(options).toMatchObject({
      vapidDetails: { subject: VAPID.VAPID_SUBJECT, publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 86400,
      urgency: 'high',
      timeout: 5000,
    });
  });

  it('skips FCM rows (slice 2) and web rows without keys', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([row('f', { kind: 'FCM', p256dh: null, auth: null }), row('w', { p256dh: null })]);
    await service.deliver(['u1'], PUSH);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it.each([404, 410])('deletes the subscription when the push service answers %i', async (statusCode) => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([row('gone')]);
    sendNotification.mockRejectedValue(Object.assign(new Error('gone'), { statusCode }));

    await service.deliver(['u1'], PUSH);

    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { endpoint: 'https://fcm.googleapis.com/gone' } });
  });

  it('keeps the subscription on 500, 429 or a timeout, and logs the status but never the endpoint', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([row('a'), row('b'), row('c')]);
    sendNotification
      .mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 500 }))
      .mockRejectedValueOnce(Object.assign(new Error('x'), { statusCode: 429 }))
      .mockRejectedValueOnce(new Error('timeout'));

    await service.deliver(['u1'], PUSH);

    expect(prisma.pushSubscription.deleteMany).not.toHaveBeenCalled();
    const logged = (Logger.prototype.warn as jest.Mock).mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('500');
    expect(logged).not.toContain('fcm.googleapis.com');
  });

  it('one failing subscription does not stop the others', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([row('a'), row('b')]);
    sendNotification.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ statusCode: 201 });

    await service.deliver(['u1'], PUSH);

    expect(sendNotification).toHaveBeenCalledTimes(2);
  });
});

describe('PushService.notify', () => {
  it('returns at once and never throws or rejects, even when the database fails', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockRejectedValue(new Error('db down'));

    expect(service.notify(['u1'], PUSH)).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));

    expect(Logger.prototype.warn).toHaveBeenCalled();
  });
});

describe('PushService.register', () => {
  const web = { kind: 'WEB' as const, endpoint: 'https://fcm.googleapis.com/x', p256dh: 'p', auth: 'a' };

  it('upserts by endpoint, moving the row to the caller and refreshing lastSeenAt', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([]);

    await service.register('u2', web);

    const args = prisma.pushSubscription.upsert.mock.calls[0][0];
    expect(args.where).toEqual({ endpoint: web.endpoint });
    expect(args.create).toMatchObject({ userId: 'u2', kind: 'WEB', endpoint: web.endpoint, p256dh: 'p', auth: 'a' });
    expect(args.update).toMatchObject({ userId: 'u2', kind: 'WEB', p256dh: 'p', auth: 'a' });
    expect(args.update.lastSeenAt).toBeInstanceOf(Date);
  });

  it('stores no keys for an FCM token', async () => {
    const { service, prisma } = setup();
    await service.register('u2', { kind: 'FCM', endpoint: 'tok'.repeat(10) });
    expect(prisma.pushSubscription.upsert.mock.calls[0][0].create).toMatchObject({ p256dh: null, auth: null });
  });

  it('keeps the 10 most recently seen rows of the user and deletes the rest', async () => {
    const { service, prisma } = setup();
    prisma.pushSubscription.findMany.mockResolvedValue([{ id: 'old-1' }, { id: 'old-2' }]);

    await service.register('u2', web);

    expect(prisma.pushSubscription.findMany).toHaveBeenCalledWith({ where: { userId: 'u2' }, orderBy: { lastSeenAt: 'desc' }, skip: 10, select: { id: true } });
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['old-1', 'old-2'] } } });
  });
});

describe('PushService.remove', () => {
  it('deletes only the caller\'s own row with that endpoint', async () => {
    const { service, prisma } = setup();
    await service.remove('u1', 'https://fcm.googleapis.com/x');
    expect(prisma.pushSubscription.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u1', endpoint: 'https://fcm.googleapis.com/x' } });
  });
});
