import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isBlockedBetween, notBlockedWith } from '../blocks/block-filter';
import { isDemoPhone } from '../common/demo';
import { announceEnded, endShares } from '../location/location-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { firstName, PushService } from '../push/push.service';
import { RealtimeService } from '../realtime/realtime.service';
import { Rating, ReviewsService } from '../reviews/reviews.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';
import { DemoReplyService } from './demo-reply.service';
import { MessageRow, messageView } from './message-view';

const MAX_MESSAGES_PER_MINUTE = 30;
const MINUTE_MS = 60 * 1000;
const LIST_LIMIT = 100;
// After a message notification, a chat sends no new push for this long, even if the recipient read it.
const PUSH_QUIET_MS = 5 * MINUTE_MS;

const withDetails = { trip: { include: { sourceCity: true, destCity: true } }, fromUser: true, toUser: true } satisfies Prisma.RequestInclude;
type RequestRow = Prisma.RequestGetPayload<{ include: typeof withDetails }>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const cityView = (city: { id: number; name: string; state: string }) => ({ id: city.id, name: city.name, state: city.state });
@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly chat: RealtimeService,
    private readonly demoReply: DemoReplyService,
    private readonly push: PushService,
    private readonly reviews: ReviewsService,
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
    if (all.length === 0) {
      void this.reviews.sweepPrompts();
      return [];
    }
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
    const review = await this.reviewFields(userId, rows);
    const items = await Promise.all(
      rows.map(async (row) => {
        const last = lastMessages.get(row.id);
        return { ...(await this.toItem(userId, row, unread.get(row.id) ?? 0, review.get(row.id)!)), lastMessage: last ? messageView(last) : null };
      }),
    );
    // Not awaited and never throws: opening Chats is the only trigger there is (no scheduler), and it must not wait for the pushes.
    void this.reviews.sweepPrompts();
    return items;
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
    const review = await this.reviewFields(userId, [request]);
    return {
      ...(await this.toItem(userId, request, unread.get(requestId) ?? 0, review.get(requestId)!)),
      phoneSharedByMe: sharedByMe,
      phoneSharedByOther: sharedByOther,
      // The number leaves the server only for an active match whose other side chose to share it.
      otherPhone: request.status === 'ACCEPTED' && sharedByOther ? other.phone : null,
      // Contact info like the phone: only here, only for an active match. Adding the handle to the profile is the opt-in.
      otherInstagram: request.status === 'ACCEPTED' ? other.instagram : null,
      // Like the phone: the coach is shown only here, only for an active match on the same train and day (BR-20f).
      sameTrain: await this.sameTrainOf(request, iAmSender),
    };
  }

  // The trip the requester liked from is not on the Request row: it is their LIKE on this trip that the owner liked back.
  private async sameTrainOf(request: RequestRow, iAmSender: boolean) {
    if (request.status !== 'ACCEPTED' || !request.trip.trainNumber) return null;
    const requesterTrip = await this.prisma.trip.findFirst({
      where: {
        ownerId: request.fromUserId,
        swipesMade: { some: { targetTripId: request.tripId, action: 'LIKE' } },
        swipesReceived: { some: { tripId: request.tripId, action: 'LIKE' } },
      },
      orderBy: { createdAt: 'asc' },
      select: { trainNumber: true, trainDate: true, trainCoach: true },
    });
    const ownerTrip = request.trip;
    if (!requesterTrip?.trainDate || !ownerTrip.trainDate || requesterTrip.trainNumber !== ownerTrip.trainNumber || requesterTrip.trainDate.getTime() !== ownerTrip.trainDate.getTime()) return null;
    const [mine, theirs] = iAmSender ? [requesterTrip, ownerTrip] : [ownerTrip, requesterTrip];
    return { number: ownerTrip.trainNumber, name: ownerTrip.trainName, date: isoDate(ownerTrip.trainDate), myCoach: mine.trainCoach, otherCoach: theirs.trainCoach };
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
    const [sender, recipient] = request.fromUserId === userId ? [request.fromUser, request.toUser] : [request.toUser, request.fromUser];
    const recipientId = recipient.id;

    // The lock makes "count, then create" atomic per sender, so parallel messages cannot pass the rate limit.
    const { message, notified, pushed } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`messages:${userId}`}))`;
      const lastMinute = await tx.message.count({ where: { senderId: userId, createdAt: { gte: new Date(Date.now() - MINUTE_MS) } } });
      if (lastMinute >= MAX_MESSAGES_PER_MINUTE) throw new HttpException('You are sending messages too fast', HttpStatus.TOO_MANY_REQUESTS);

      const created = await tx.message.create({ data: { requestId, senderId: userId, body } });
      // One notification per unread stretch: while the recipient has not read the earlier ones, more would only be noise.
      const unread = await tx.notification.findFirst({
        where: { userId: recipientId, requestId, type: 'MESSAGE', read: false },
        select: { id: true },
      });
      // The quiet window lives in Postgres, so it survives restarts and Render sleeps. It limits only the push; the bell follows the unread rule above.
      const recent =
        !unread &&
        (await tx.notification.findFirst({
          where: { userId: recipientId, requestId, type: 'MESSAGE', createdAt: { gte: new Date(Date.now() - PUSH_QUIET_MS) } },
          select: { id: true },
        }));
      if (!unread) await tx.notification.create({ data: { userId: recipientId, type: 'MESSAGE', requestId } });
      return { message: messageView(created), notified: !unread, pushed: !unread && !recent };
    });
    this.chat.emit([userId, recipientId], 'message', { requestId, message });
    if (notified) this.chat.emit([recipientId], 'notification', { type: 'MESSAGE', requestId });
    if (pushed) {
      this.push.notify([recipientId], { title: 'New message', body: `${firstName(sender.name)} sent you a message`, url: `chat/${requestId}`, tag: `chat-${requestId}` });
    }
    // A demo traveller answers after the commit, because the reply may wait on a network call. Not awaited; it never throws, the catch is only a backstop.
    if (isDemoPhone(recipient.phone)) {
      this.demoReply
        .reply({ requestId, realUserId: userId, demoUserId: recipientId, destCity: request.trip.destCity.name })
        .catch(() => undefined);
    }
    return message;
  }

  async sharePhone(userId: string, requestId: string, share: boolean) {
    const request = await this.load(userId, requestId);
    const data = request.fromUserId === userId ? { phoneSharedByFrom: share } : { phoneSharedByTo: share };
    const updated = await this.prisma.request.updateMany({ where: { id: requestId, status: 'ACCEPTED' }, data });
    if (updated.count === 0) throw new ForbiddenException('You can share your number once you match');
    this.chat.emit([request.fromUserId, request.toUserId], 'request-updated', { requestId, status: 'ACCEPTED' });
  }

  // Participants only; anyone else gets the same 404 as for an unknown id. A caller inside a transaction passes its client, so the read needs no second connection.
  async load(userId: string, requestId: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const request = await db.request.findFirst({
      where: { id: requestId, OR: [{ fromUserId: userId }, { toUserId: userId }] },
      include: withDetails,
    });
    if (!request) throw new NotFoundException('Request not found');
    return request;
  }

  // The write only happens if the match is still ACCEPTED, so two parallel cancels cannot both win.
  private async move(request: RequestRow) {
    // The live location shared in this match ends in the same transaction as the match.
    const ended = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.request.updateMany({ where: { id: request.id, status: 'ACCEPTED' }, data: { status: 'CANCELLED' } });
      if (moved.count === 0) throw new ConflictException('This match has already been cancelled');
      return endShares(tx, { audience: 'MATCH', requestId: request.id });
    });
    await announceEnded(this.prisma, this.chat, ended);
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

  // The review parts of each item, from two batched lookups for the whole response.
  private async reviewFields(viewerId: string, rows: RequestRow[]) {
    const otherId = (row: RequestRow) => (row.fromUserId === viewerId ? row.toUserId : row.fromUserId);
    const [ratings, states] = await Promise.all([this.reviews.ratingsFor([...new Set(rows.map(otherId))]), this.reviews.statesFor(viewerId, rows)]);
    return new Map(rows.map((row) => [row.id, { rating: ratings.get(otherId(row)) ?? null, ...states.get(row.id)! }]));
  }

  private async toItem(viewerId: string, request: RequestRow, unreadCount: number, review: { rating: Rating | null; canReview: boolean; myReviewStars: number | null }) {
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
        dateFlex: request.trip.dateFlex,
        includeNearby: request.trip.includeNearby,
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
        isDemo: isDemoPhone(other.phone),
        rating: review.rating,
      },
      unreadCount,
      canReview: review.canReview,
      myReviewStars: review.myReviewStars,
    };
  }
}
