import { io, Socket } from 'socket.io-client';
import { AddressInfo } from 'node:net';
import { createTestApp, loginAsAdmin, loginVerified, resetDb, TestContext, bearer } from './helpers';
import { addDays, todayIST } from '../src/trips/dates';

describe('chat sockets (e2e)', () => {
  let ctx: TestContext;
  let baseUrl: string;
  const open: Socket[] = [];

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    await ctx.app.listen(0);
    baseUrl = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterEach(() => open.splice(0).forEach((socket) => socket.close()));
  afterAll(() => ctx.app.close());

  const connect = (token?: string) => {
    const socket = io(`${baseUrl}/chat`, { auth: token === undefined ? {} : { token }, transports: ['websocket'], reconnection: false });
    open.push(socket);
    return socket;
  };
  // Resolves with the first payload of the event; rejects if it does not come.
  const next = <T = unknown>(socket: Socket, event: string, ms = 3000) =>
    new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms} ms`)), ms);
      socket.once(event, (payload: T) => {
        clearTimeout(timer);
        resolve(payload);
      });
    });
  const connected = async (token: string) => {
    const socket = connect(token);
    await next(socket, 'connect');
    return socket;
  };
  const rejected = (token?: string) => next<Error>(connect(token), 'connect_error');
  const api = (who: { accessToken: string }) => ({
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });

  const setup = async () => {
    const owner = await loginVerified(ctx, { gender: 'FEMALE' });
    const sender = await loginVerified(ctx, { gender: 'MALE' });
    const city = (name: string) => ctx.prisma.city.upsert({ where: { name_state: { name, state: 'X' } }, create: { name, state: 'X' }, update: {} });
    const tripFor = async (ownerId: string) =>
      (
        await ctx.prisma.trip.create({
          data: {
            ownerId,
            sourceCityId: (await city('A')).id,
            destCityId: (await city('B')).id,
            dateFrom: new Date(`${addDays(todayIST(), 5)}T00:00:00Z`),
            dateTo: new Date(`${addDays(todayIST(), 6)}T00:00:00Z`),
            mode: 'BUS',
            lookingFor: 'ANY',
          },
        })
      ).id;
    return { owner, sender, tripId: await tripFor(owner.user.id), senderTripId: await tripFor(sender.user.id) };
  };
  const swipe = (who: { accessToken: string }, tripId: string, targetTripId: string) =>
    api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action: 'LIKE' });

  it('rejects a missing, malformed, banned or deleted user\'s token at the handshake', async () => {
    expect((await rejected()).message).toBe('UNAUTHORIZED');
    expect((await rejected('not.a.jwt')).message).toBe('UNAUTHORIZED');

    const banned = await loginVerified(ctx);
    await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });
    expect((await rejected(banned.accessToken)).message).toBe('ACCOUNT_SUSPENDED');

    const deleted = await loginVerified(ctx);
    await ctx.prisma.user.update({ where: { id: deleted.user.id }, data: { deletedAt: new Date() } });
    expect((await rejected(deleted.accessToken)).message).toBe('UNAUTHORIZED');
  });

  it('delivers match and message events to the right people only', async () => {
    const { owner, sender, tripId, senderTripId } = await setup();
    const stranger = await loginVerified(ctx);
    const ownerSocket = await connected(owner.accessToken);
    const senderSocket = await connected(sender.accessToken);
    const strangerSocket = await connected(stranger.accessToken);
    const strangerEvents: string[] = [];
    strangerSocket.onAny((event) => strangerEvents.push(event));

    // A one-sided like is silent: the other person's socket hears nothing.
    const ownerEvents: string[] = [];
    ownerSocket.onAny((event) => ownerEvents.push(event));
    await swipe(owner, tripId, senderTripId).expect(201);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(ownerEvents).toEqual([]);

    const matchedEvents = Promise.all([next(ownerSocket, 'notification'), next(senderSocket, 'notification')]);
    const requestId = (await swipe(sender, senderTripId, tripId).expect(201)).body.requestId;
    expect(await matchedEvents).toEqual([{ type: 'MATCH', requestId }, { type: 'MATCH', requestId }]);

    const bothGetMessage = Promise.all([next<{ requestId: string; message: { body: string } }>(ownerSocket, 'message'), next<{ requestId: string; message: { body: string } }>(senderSocket, 'message')]);
    const recipientNotified = next(ownerSocket, 'notification');
    const sent = await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'Hello' }).expect(201);
    const [toOwner, toSender] = await bothGetMessage;
    expect(toOwner).toEqual({ requestId, message: sent.body });
    expect(toSender).toEqual(toOwner);
    expect(await recipientNotified).toEqual({ type: 'MESSAGE', requestId });

    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(strangerEvents).toEqual([]);
  });

  it('sends no second notification event while the first message notification is unread, but still sends the message', async () => {
    const { owner, sender, tripId, senderTripId } = await setup();
    await swipe(owner, tripId, senderTripId).expect(201);
    const requestId = (await swipe(sender, senderTripId, tripId).expect(201)).body.requestId;
    await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'one' }).expect(201);
    const ownerSocket = await connected(owner.accessToken);
    const events: string[] = [];
    ownerSocket.onAny((event) => events.push(event));

    await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'two' }).expect(201);
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(events).toEqual(['message']);
  });

  const acceptedPair = async () => {
    const { owner, sender, tripId, senderTripId } = await setup();
    await swipe(owner, tripId, senderTripId).expect(201);
    const requestId = (await swipe(sender, senderTripId, tripId).expect(201)).body.requestId;
    return { owner, sender, requestId };
  };

  it('sends request-updated to both sides when phone sharing changes, and when a block cancels the request', async () => {
    const { owner, sender, requestId } = await acceptedPair();
    const ownerSocket = await connected(owner.accessToken);
    const senderSocket = await connected(sender.accessToken);

    const shared = Promise.all([next(ownerSocket, 'request-updated'), next(senderSocket, 'request-updated')]);
    await api(sender).post(`/requests/${requestId}/share-phone`).send({ share: true }).expect(204);
    expect(await shared).toEqual([{ requestId, status: 'ACCEPTED' }, { requestId, status: 'ACCEPTED' }]);

    const cancelled = Promise.all([next(ownerSocket, 'request-updated'), next(senderSocket, 'request-updated')]);
    await api(owner).post('/blocks').send({ userId: sender.user.id }).expect(204);
    expect(await cancelled).toEqual([{ requestId, status: 'CANCELLED' }, { requestId, status: 'CANCELLED' }]);
  });

  it('disconnects a banned user\'s sockets', async () => {
    const admin = await loginAsAdmin(ctx);
    const user = await loginVerified(ctx);
    const socket = await connected(user.accessToken);

    const gone = next(socket, 'disconnect');
    await api(admin).post(`/admin/users/${user.user.id}/ban`).send({ reason: 'Harassment' }).expect(204);

    await gone;
    expect(socket.connected).toBe(false);
  });

  it('on account deletion tells the other side the request was cancelled, and disconnects the user\'s sockets', async () => {
    const { owner, sender, requestId } = await acceptedPair();
    const ownerSocket = await connected(owner.accessToken);
    const senderSocket = await connected(sender.accessToken);

    const updated = next(senderSocket, 'request-updated');
    const gone = next(ownerSocket, 'disconnect');
    await api(owner).delete('/me').expect(204);

    expect(await updated).toEqual({ requestId, status: 'CANCELLED' });
    await gone;
    expect(senderSocket.connected).toBe(true);
  });

  it('ignores anything a client sends: there are no client-to-server events', async () => {
    const { owner } = await setup();
    const socket = await connected(owner.accessToken);
    const events: string[] = [];
    socket.onAny((event) => events.push(event));

    socket.emit('message', { requestId: 'x', message: { body: 'forged' } });
    socket.emit('join', 'user:someone-else');
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(events).toEqual([]);
    expect(socket.connected).toBe(true);
  });

  it('allows only the website origin (CORS)', async () => {
    const res = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: 'http://localhost:5173' } });
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const other = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: 'http://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).not.toBe('http://evil.example');
  });
});
