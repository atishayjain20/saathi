import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { Message, Prisma, RequestStatus } from '@prisma/client';
import { isBlockedBetween, notBlockedWith } from '../blocks/block-filter';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StorageService } from '../storage/storage.service';
import { todayIST } from '../trips/dates';
import { lookingForsAllowing, ownerVisibleTo } from '../trips/matching';
import { ageOn } from '../users/age';
import { CreateRequestDto } from './dto';

const MAX_REQUESTS_PER_DAY = 20;
const MAX_MESSAGES_PER_MINUTE = 30;
const MINUTE_MS = 60 * 1000;
const LIST_LIMIT = 100;
const DECLINE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

const withDetails = { trip: { include: { sourceCity: true, destCity: true } }, fromUser: true, toUser: true } satisfies Prisma.RequestInclude;
type RequestRow = Prisma.RequestGetPayload<{ include: typeof withDetails }>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const cityView = (city: { id: number; name: string; state: string }) => ({ id: city.id, name: city.name, state: city.state });
const messageView = (message: Pick<Message, 'id' | 'senderId' | 'body' | 'createdAt' | 'deletedAt'>) => ({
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

  async create(userId: string, tripId: string, dto: CreateRequestDto) {
    const sender = await this.prisma.user.findUnique({ where: { id: userId }, select: { gender: true, verificationStatus: true } });
    if (sender?.verificationStatus !== 'APPROVED') throw new ForbiddenException('Verify your ID before sending requests');

    // The trip must be one the search would show this user. Anything else is a 404, so a hidden trip is not revealed.
    // The user's own trip is let through only to give it a clearer error.
    const trip = sender.gender
      ? await this.prisma.trip.findFirst({
          where: {
            id: tripId,
            OR: [{ ownerId: userId }, { lookingFor: { in: lookingForsAllowing(sender.gender) }, owner: ownerVisibleTo(userId) }],
          },
        })
      : null;
    if (!trip) throw new NotFoundException('Trip not found');
    if (trip.ownerId === userId) throw new BadRequestException('You cannot send a request on your own trip');
    if (trip.status !== 'OPEN' || isoDate(trip.dateTo) < todayIST()) throw new BadRequestException('This trip is no longer open');

    // The lock makes "check, then create" atomic per sender, so parallel requests cannot pass the duplicate check or the daily limit.
    const request = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`requests:${userId}`}))`;
      const open = await tx.request.findFirst({
        where: { tripId, fromUserId: userId, status: { in: ['PENDING', 'ACCEPTED'] } },
        select: { id: true },
      });
      if (open) throw new ConflictException('You already have a request on this trip');
      // A decline is final for a week, so a declined person cannot keep asking the same owner.
      const declined = await tx.request.findFirst({
        where: { tripId, fromUserId: userId, status: 'DECLINED', updatedAt: { gt: new Date(Date.now() - DECLINE_COOLDOWN_MS) } },
        orderBy: { updatedAt: 'desc' },
        select: { updatedAt: true },
      });
      if (declined) {
        throw new ConflictException(`You can request again after ${todayIST(new Date(declined.updatedAt.getTime() + DECLINE_COOLDOWN_MS))}`);
      }
      const sentToday = await tx.request.count({ where: { fromUserId: userId, createdAt: { gte: startOfTodayIST() } } });
      if (sentToday >= MAX_REQUESTS_PER_DAY) throw new HttpException('You have sent too many requests today', HttpStatus.TOO_MANY_REQUESTS);

      const created = await tx.request.create({
        data: { tripId, fromUserId: userId, toUserId: trip.ownerId, message: dto.message?.trim() || null },
        include: withDetails,
      });
      await tx.notification.create({ data: { userId: trip.ownerId, type: 'REQUEST_RECEIVED', requestId: created.id } });
      return created;
    });
    this.chat.emit([trip.ownerId], 'notification', { type: 'REQUEST_RECEIVED', requestId: request.id });
    return this.toItem(userId, request, 0);
  }

  async list(userId: string, box: 'incoming' | 'outgoing') {
    const where: Prisma.RequestWhereInput =
      box === 'incoming' ? { toUserId: userId, fromUser: notBlockedWith(userId) } : { fromUserId: userId, toUser: notBlockedWith(userId) };
    const rows = await this.prisma.request.findMany({ where, orderBy: { createdAt: 'desc' }, take: LIST_LIMIT, include: withDetails });
    const unread = await this.unreadCounts(userId, rows.map((row) => row.id));
    return Promise.all(rows.map((row) => this.toItem(userId, row, unread.get(row.id) ?? 0)));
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
      // The number leaves the server only for an accepted request whose other side chose to share it.
      otherPhone: request.status === 'ACCEPTED' && sharedByOther ? other.phone : null,
    };
  }

  async accept(userId: string, requestId: string) {
    const request = await this.load(userId, requestId);
    if (request.toUserId !== userId) throw new ForbiddenException('Only the trip owner can accept a request');
    const owner = await this.prisma.user.findUnique({ where: { id: userId }, select: { verificationStatus: true } });
    if (owner?.verificationStatus !== 'APPROVED') throw new ForbiddenException('Verify your ID before accepting');
    // The sender may have been banned, deleted or blocked since asking.
    const { fromUser } = request;
    if (fromUser.deletedAt || fromUser.bannedAt || (await isBlockedBetween(this.prisma, request.fromUserId, request.toUserId))) {
      throw new ConflictException('This request is no longer available');
    }

    await this.move(request, 'PENDING', 'ACCEPTED', 'REQUEST_ACCEPTED');
  }

  async decline(userId: string, requestId: string) {
    const request = await this.load(userId, requestId);
    if (request.toUserId !== userId) throw new ForbiddenException('Only the trip owner can decline a request');
    await this.move(request, 'PENDING', 'DECLINED');
  }

  async cancel(userId: string, requestId: string) {
    const request = await this.load(userId, requestId);
    if (request.fromUserId !== userId) throw new ForbiddenException('Only the sender can cancel a request');
    await this.move(request, { in: ['PENDING', 'ACCEPTED'] }, 'CANCELLED');
  }

  async listMessages(userId: string, requestId: string, query: { before?: string; limit: number }) {
    const request = await this.load(userId, requestId);
    if (request.status !== 'ACCEPTED') throw new ForbiddenException('Chat opens when the request is accepted');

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
    await this.prisma.notification.updateMany({ where: { userId, requestId, type: 'MESSAGE', read: false }, data: { read: true } });
    return newestFirst.reverse().map(messageView);
  }

  async sendMessage(userId: string, requestId: string, body: string) {
    const request = await this.load(userId, requestId);
    if (request.status !== 'ACCEPTED') throw new ForbiddenException('Chat opens when the request is accepted');
    if (await isBlockedBetween(this.prisma, request.fromUserId, request.toUserId)) throw new ForbiddenException('You cannot message this user');
    const recipientId = request.fromUserId === userId ? request.toUserId : request.fromUserId;

    // The lock makes "count, then create" atomic per sender, so parallel messages cannot pass the rate limit.
    const { message, notified } = await this.prisma.$transaction(async (tx) => {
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
      return { message: messageView(created), notified: !unread };
    });
    this.chat.emit([userId, recipientId], 'message', { requestId, message });
    if (notified) this.chat.emit([recipientId], 'notification', { type: 'MESSAGE', requestId });
    return message;
  }

  async sharePhone(userId: string, requestId: string, share: boolean) {
    const request = await this.load(userId, requestId);
    const data = request.fromUserId === userId ? { phoneSharedByFrom: share } : { phoneSharedByTo: share };
    const updated = await this.prisma.request.updateMany({ where: { id: requestId, status: 'ACCEPTED' }, data });
    if (updated.count === 0) throw new ForbiddenException('Phone sharing is only possible for an accepted request');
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

  // The write only happens if the request is still in the expected status, so two parallel decisions cannot both win.
  private async move(request: RequestRow, from: Prisma.RequestWhereInput['status'], to: RequestStatus, notify?: 'REQUEST_ACCEPTED') {
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.request.updateMany({ where: { id: request.id, status: from }, data: { status: to } });
      if (moved.count === 0) throw new ConflictException('This request has already changed');
      if (notify) await tx.notification.create({ data: { userId: request.fromUserId, type: notify, requestId: request.id } });
    });
    if (notify) this.chat.emit([request.fromUserId], 'notification', { type: notify, requestId: request.id });
    this.chat.emit([request.fromUserId, request.toUserId], 'request-updated', { requestId: request.id, status: to });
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

  private async toItem(viewerId: string, request: RequestRow, unreadCount: number) {
    const other = request.fromUserId === viewerId ? request.toUser : request.fromUser;
    return {
      id: request.id,
      status: request.status,
      message: request.message,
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

// Midnight in India, as an instant.
const startOfTodayIST = () => new Date(`${todayIST()}T00:00:00+05:30`);
