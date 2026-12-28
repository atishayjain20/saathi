import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Message, Prisma } from '@prisma/client';
import { isBlockedBetween, notBlockedWith } from '../blocks/block-filter';
import { DEMO_REPLIES, isDemoPhone } from '../common/demo';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';

const MAX_MESSAGES_PER_MINUTE = 30;
const MINUTE_MS = 60 * 1000;
const LIST_LIMIT = 100;

const withDetails = { trip: { include: { sourceCity: true, destCity: true } }, fromUser: true, toUser: true } satisfies Prisma.RequestInclude;
type RequestRow = Prisma.RequestGetPayload<{ include: typeof withDetails }>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const cityView = (city: { id: number; name: string; state: string }) => ({ id: city.id, name: city.name, state: city.state });
type MessageRow = Pick<Message, 'id' | 'senderId' | 'body' | 'createdAt' | 'deletedAt'>;
const messageView = (message: MessageRow) => ({
  id: message.id,
  senderId: message.senderId,
  // The text of a deleted account is gone.
  body: message.deletedAt ? null : message.body,
  deleted: Boolean(message.deletedAt),
  createdAt: message.createdAt.toISOString(),
});

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly chat: RealtimeService,
  ) {}

  // Every match I am part of, from either side, latest message first; pairs with a block are left out.
  async list(userId: string) {
    const where: Prisma.RequestWhereInput = {
      OR: [
        { toUserId: userId, fromUser: notBlockedWith(userId) },
        { fromUserId: userId, toUser: notBlockedWith(userId) },
      ],
    };
    // Sorted by latest activity in memory (a user has few matches), so the limit applies after the sort.
    const all = await this.prisma.request.findMany({ where, select: { id: true, createdAt: true } });
    if (all.length === 0) return [];
    const lastActivity = await this.lastActivity(all.map((request) => request.id));
    const activity = (request: { id: string; createdAt: Date }) => (lastActivity.get(request.id) ?? request.createdAt).getTime();
    const order = all
      .sort((a, b) => activity(b) - activity(a) || (a.id < b.id ? 1 : -1))
      .slice(0, LIST_LIMIT)
      .map((request) => request.id);
    const loaded = await this.prisma.request.findMany({ where: { id: { in: order } }, include: withDetails });
    const rows = order.map((id) => loaded.find((row) => row.id === id)!);
    const unread = await this.unreadCounts(userId, rows.map((row) => row.id));
    const lastMessages = await this.lastMessages(rows.filter((row) => row.status === 'ACCEPTED').map((row) => row.id));
    return Promise.all(
      rows.map(async (row) => {
        const last = lastMessages.get(row.id);
        return { ...(await this.toItem(userId, row, unread.get(row.id) ?? 0)), lastMessage: last ? messageView(last) : null };
      }),
    );
  }

  async get(userId: string, requestId: string) {
    const request = await this.load(userId, requestId);
    // Either side blocking the other hides the request from both.
    if (await isBlockedBetween(this.prisma, request.fromUserId, request.toUserId)) throw new NotFoundException('Request not found');

    const iAmSender = request.fromUserId === userId;
    const sharedByMe = iAmSender ? request.phoneSharedByFrom : request.phoneSharedByTo;
    const sharedByOther = iAmSender ? request.phoneSharedByTo : request.phoneSharedByFrom;
    const other = iAmSender ? request.toUser : request.fromUser;
    const unread = await this.unreadCounts(userId, [requestId]);
    return {
      ...(await this.toItem(userId, request, unread.get(requestId) ?? 0)),
      phoneSharedByMe: sharedByMe,
      phoneSharedByOther: sharedByOther,
      // The number leaves the server only for an active match whose other side chose to share it.
      otherPhone: request.status === 'ACCEPTED' && sharedByOther ? other.phone : null,
    };
  }

  async cancel(userId: string, requestId: string) {
    const request = await this.load(userId, requestId);
    await this.move(request);
  }

  async listMessages(userId: string, requestId: string, query: { before?: string; limit: number }) {
    const request = await this.load(userId, requestId);
    if (request.status !== 'ACCEPTED') throw new ForbiddenException('This chat is closed');

    let olderThan: Prisma.MessageWhereInput = {};
    if (query.before) {
      // The cursor must belong to this request, so ids from other chats are not accepted.
      const cursor = await this.prisma.message.findFirst({ where: { id: query.before, requestId }, select: { id: true, createdAt: true } });
      if (!cursor) throw new BadRequestException('Unknown message');
      olderThan = { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] };
    }
    const newestFirst = await this.prisma.message.findMany({
      where: { requestId, ...olderThan },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    await this.prisma.notification.updateMany({ where: { userId, requestId, type: { in: ['MESSAGE', 'MATCH'] }, read: false }, data: { read: true } });
    return newestFirst.reverse().map(messageView);
  }

  async sendMessage(userId: string, requestId: string, body: string) {
    const request = await this.load(userId, requestId);
    if (request.status !== 'ACCEPTED') throw new ForbiddenException('This chat is closed');
    if (await isBlockedBetween(this.prisma, request.fromUserId, request.toUserId)) throw new ForbiddenException('You cannot message this user');
    const recipient = request.fromUserId === userId ? request.toUser : request.fromUser;
    const recipientId = recipient.id;

    // The lock makes "count, then create" atomic per sender, so parallel messages cannot pass the rate limit.
    const { message, notified, reply } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`messages:${userId}`}))`;
      const lastMinute = await tx.message.count({ where: { senderId: userId, createdAt: { gte: new Date(Date.now() - MINUTE_MS) } } });
      if (lastMinute >= MAX_MESSAGES_PER_MINUTE) throw new HttpException('You are sending messages too fast', HttpStatus.TOO_MANY_REQUESTS);

      const created = await tx.message.create({ data: { requestId, senderId: userId, body } });
      // One notification per unread stretch: while the recipient has not read the earlier ones, more would only be noise.
      const unread = await tx.notification.findFirst({
        where: { userId: recipientId, requestId, type: 'MESSAGE', read: false },
        select: { id: true },
      });
      if (!unread) await tx.notification.create({ data: { userId: recipientId, type: 'MESSAGE', requestId } });
      // A demo traveller answers at once. The sender is in this chat, so the reply needs no notification.
      // 1 ms later than the message, so a reload never sorts the reply first.
      let reply: ReturnType<typeof messageView> | null = null;
      if (isDemoPhone(recipient.phone)) {
        const sent = await tx.message.count({ where: { requestId, senderId: recipientId } });
        reply = messageView(await tx.message.create({ data: { requestId, senderId: recipientId, body: DEMO_REPLIES[sent % DEMO_REPLIES.length], createdAt: new Date(created.createdAt.getTime() + 1) } }));
      }
      return { message: messageView(created), notified: !unread, reply };
    });
    this.chat.emit([userId, recipientId], 'message', { requestId, message });
    if (reply) this.chat.emit([userId], 'message', { requestId, message: reply });
    if (notified) this.chat.emit([recipientId], 'notification', { type: 'MESSAGE', requestId });
    return message;
  }

  async sharePhone(userId: string, requestId: string, share: boolean) {
    const request = await this.load(userId, requestId);
    const data = request.fromUserId === userId ? { phoneSharedByFrom: share } : { phoneSharedByTo: share };
    const updated = await this.prisma.request.updateMany({ where: { id: requestId, status: 'ACCEPTED' }, data });
    if (updated.count === 0) throw new ForbiddenException('You can share your number once you match');
    this.chat.emit([request.fromUserId, request.toUserId], 'request-updated', { requestId, status: 'ACCEPTED' });
  }

  // Participants only; anyone else gets the same 404 as for an unknown id.
  private async load(userId: string, requestId: string) {
    const request = await this.prisma.request.findFirst({
      where: { id: requestId, OR: [{ fromUserId: userId }, { toUserId: userId }] },
      include: withDetails,
    });
    if (!request) throw new NotFoundException('Request not found');
    return request;
  }

  // The write only happens if the match is still ACCEPTED, so two parallel cancels cannot both win.
  private async move(request: RequestRow) {
    const moved = await this.prisma.request.updateMany({ where: { id: request.id, status: 'ACCEPTED' }, data: { status: 'CANCELLED' } });
    if (moved.count === 0) throw new ConflictException('This match has already been cancelled');
    this.chat.emit([request.fromUserId, request.toUserId], 'request-updated', { requestId: request.id, status: 'CANCELLED' });
  }

  // Unread notifications of this user per request (message notifications are merged, so this counts stretches, not messages).
  private async unreadCounts(userId: string, requestIds: string[]) {
    const groups = await this.prisma.notification.groupBy({
      by: ['requestId'],
      where: { userId, read: false, requestId: { in: requestIds } },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.requestId, group._count._all]));
  }

  // The time of the newest message per request, counted for cancelled matches too.
  private async lastActivity(requestIds: string[]) {
    const rows = await this.prisma.$queryRaw<{ requestId: string; at: Date }[]>`
      SELECT "requestId", max("createdAt") AS at FROM "Message" WHERE "requestId" = ANY(${requestIds}::text[]) GROUP BY "requestId"`;
    return new Map(rows.map((row) => [row.requestId, row.at]));
  }

  // The newest message of each request in one query. Prisma's nested take: 1 would load them all, so this uses the (requestId, createdAt, id) index directly.
  private async lastMessages(requestIds: string[]) {
    if (requestIds.length === 0) return new Map<string, MessageRow>();
    const rows = await this.prisma.$queryRaw<(MessageRow & { requestId: string })[]>`
      SELECT m.* FROM unnest(${requestIds}::text[]) AS r(id)
      CROSS JOIN LATERAL (
        SELECT id, "requestId", "senderId", body, "createdAt", "deletedAt" FROM "Message"
        WHERE "requestId" = r.id ORDER BY "createdAt" DESC, id DESC LIMIT 1
      ) m`;
    return new Map(rows.map((row) => [row.requestId, row]));
  }

  private async toItem(viewerId: string, request: RequestRow, unreadCount: number) {
    const other = request.fromUserId === viewerId ? request.toUser : request.fromUser;
    return {
      id: request.id,
      status: request.status,
      createdAt: request.createdAt.toISOString(),
      trip: {
        id: request.trip.id,
        sourceCity: cityView(request.trip.sourceCity),
        destCity: cityView(request.trip.destCity),
        dateFrom: isoDate(request.trip.dateFrom),
        dateTo: isoDate(request.trip.dateTo),
        mode: request.trip.mode,
      },
      // A deleted account has had its profile wiped: name, age, gender and photo come out null.
      otherUser: {
        id: other.id,
        name: other.name,
        age: other.dob ? ageOn(other.dob) : null,
        gender: other.gender,
        photoUrl: await this.storage.createViewUrl(other.photoKey, other.photoEtag),
        verified: !other.deletedAt && other.verificationStatus === 'APPROVED',
      },
      unreadCount,
    };
  }
}
