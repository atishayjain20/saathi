import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, TripStatus } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';
import { isDemoPhone } from '../common/demo';
import { announceEnded, endShares } from '../location/location-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { firstName, PushService } from '../push/push.service';
import { RealtimeService } from '../realtime/realtime.service';
import { MessageRow, messageView } from '../requests/message-view';
import { ReviewsService } from '../reviews/reviews.service';
import { StorageService } from '../storage/storage.service';
import { toDate, todayIST } from '../trips/dates';
import { lookingForAllows } from '../trips/matching';
import { cityView, ownerCard } from '../trips/owner-card';
import { ageOn } from '../users/age';
import { groupCounts, MAX_GROUP_MEMBERS } from './group-counts';
import { announceGroupChanges } from './group-lifecycle';

const LIST_LIMIT = 50;
const MINUTE_MS = 60 * 1000;
const MAX_MESSAGES_PER_MINUTE = 30;
// After a group-message push, that person gets no new push from the group for this long, and not before they have read it.
const PUSH_QUIET_MS = 5 * MINUTE_MS;
const UNREAD_CAP = 99;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const withTrip = {
  trip: { include: { sourceCity: true, destCity: true, owner: { select: { id: true, name: true, photoKey: true, photoEtag: true } } } },
  user: { select: { name: true } },
} satisfies Prisma.TripMemberInclude;
type MemberRow = Prisma.TripMemberGetPayload<{ include: typeof withTrip }>;
type Db = Prisma.TransactionClient | PrismaService;

@Injectable()
export class GroupsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
    private readonly push: PushService,
    private readonly reviews: ReviewsService,
  ) {}

  // My groups: every group I am in (ended ones too) and my requests waiting on an open trip. Latest activity first.
  async list(userId: string) {
    const today = toDate(todayIST());
    const rows = await this.prisma.tripMember.findMany({
      where: {
        userId,
        trip: { isGroup: true },
        OR: [{ status: 'MEMBER' }, { status: 'PENDING', trip: { status: 'OPEN', dateTo: { gte: today } } }],
      },
      include: withTrip,
    });
    if (rows.length === 0) return [];

    const counts = await groupCounts(this.prisma, rows.map((row) => row.tripId));
    // Unread and the last message only for chats I can open: a member of a group that has not ended.
    const live = rows.filter((row) => row.status === 'MEMBER' && row.trip.status === TripStatus.OPEN).map((row) => row.tripId);
    const unread = live.length > 0 ? await this.unreadCounts(userId, live) : new Map<string, number>();
    const last = live.length > 0 ? await this.lastMessages(userId, live) : new Map<string, MessageRow>();

    const items = await Promise.all(
      rows.map(async (row) => {
        const lastMessage = last.get(row.tripId);
        const activity = (lastMessage?.createdAt ?? row.createdAt).getTime();
        const group = counts.get(row.tripId)!;
        const item = {
          ...(await this.itemOf(userId, row)),
          memberCount: group.memberCount,
          maxMembers: MAX_GROUP_MEMBERS,
          // Only the host sees the number of requests.
          pendingCount: row.trip.ownerId === userId ? group.pendingCount : 0,
          unreadCount: unread.get(row.tripId) ?? 0,
          lastMessage: lastMessage ? messageView(lastMessage) : null,
        };
        return { activity, item };
      }),
    );
    return items
      .sort((a, b) => b.activity - a.activity || (a.item.tripId < b.item.tripId ? 1 : -1))
      .slice(0, LIST_LIMIT)
      .map(({ item }) => item);
  }

  async get(userId: string, tripId: string) {
    const row = await this.requireMember(this.prisma, userId, tripId);
    const isHost = row.trip.ownerId === userId;
    const withProfile = { user: { include: { homeCity: true } } };
    const members = await this.prisma.tripMember.findMany({ where: { tripId, status: 'MEMBER' }, include: withProfile, orderBy: { createdAt: 'asc' } });
    // The host reads each requester's profile before deciding; members never see requests.
    const pending = isHost ? await this.prisma.tripMember.findMany({ where: { tripId, status: 'PENDING' }, include: withProfile, orderBy: { createdAt: 'asc' } }) : [];
    const ratings = await this.reviews.ratingsFor([...members, ...pending].map((entry) => entry.userId));
    const unread = row.trip.status === TripStatus.OPEN ? await this.unreadCounts(userId, [tripId]) : new Map<string, number>();

    return {
      ...(await this.itemOf(userId, row)),
      memberCount: members.length,
      maxMembers: MAX_GROUP_MEMBERS,
      pendingCount: pending.length,
      unreadCount: unread.get(tripId) ?? 0,
      // The host first.
      members: await Promise.all(
        [...members].sort((a, b) => Number(b.userId === row.trip.ownerId) - Number(a.userId === row.trip.ownerId)).map(async ({ user }) => ({
          id: user.id,
          // A deleted account has had its profile wiped, but its row is LEFT, so it is not listed here.
          name: user.name,
          age: user.dob ? ageOn(user.dob) : null,
          gender: user.gender,
          photoUrl: await this.storage.createViewUrl(user.photoKey, user.photoEtag),
          verified: !user.deletedAt && user.verificationStatus === 'APPROVED',
          isDemo: isDemoPhone(user.phone),
          rating: ratings.get(user.id) ?? null,
          isHost: user.id === row.trip.ownerId,
        })),
      ),
      pending: await Promise.all(
        pending.map(async (entry) => ({ user: await ownerCard(this.storage, entry.user, ratings.get(entry.userId) ?? null), requestedAt: entry.createdAt.toISOString() })),
      ),
    };
  }

  // Approving re-checks everything under the group lock, because time has passed since the request. A check that fails
  // declines the request for good (that decision is committed, then the host gets the 409), and nobody is pushed.
  async approve(hostId: string, tripId: string, userId: string) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      // The lock makes "count the members, then add one" atomic, so two approvals cannot both take the last seat.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group:${tripId}`}))`;
      const trip = await this.requireHostedTrip(tx, hostId, tripId);
      const row = await tx.tripMember.findUnique({
        where: { tripId_userId: { tripId, userId } },
        include: { user: { select: { gender: true, verificationStatus: true, bannedAt: true, deletedAt: true } } },
      });
      if (row?.status !== 'PENDING') throw new ConflictException('This request is no longer available');
      if (trip.status !== TripStatus.OPEN || isoDate(trip.dateTo) < todayIST()) throw new ConflictException('This trip has ended');

      const members = await tx.tripMember.findMany({ where: { tripId, status: 'MEMBER' }, include: { user: { select: { id: true, gender: true } } } });
      const memberIds = members.map((member) => member.userId);
      const gender = row.user.gender;
      const blocked = await tx.block.count({
        where: { OR: [{ blockerId: userId, blockedId: { in: memberIds } }, { blockerId: { in: memberIds }, blockedId: userId }] },
      });
      const eligible =
        gender !== null &&
        !row.user.bannedAt &&
        !row.user.deletedAt &&
        row.user.verificationStatus === 'APPROVED' &&
        blocked === 0 &&
        lookingForAllows(trip.lookingFor, gender) &&
        // The requester's own preference, saved when they asked, against everyone in the group now.
        members.every((member) => member.user.gender !== null && lookingForAllows(row.lookingFor ?? 'ANY', member.user.gender));
      if (!eligible) {
        await tx.tripMember.updateMany({ where: { tripId, userId, status: 'PENDING' }, data: { status: 'DECLINED' } });
        return { kind: 'declined' as const };
      }
      if (members.length >= MAX_GROUP_MEMBERS) throw new ConflictException('This group is full');

      // The write only happens if the request is still PENDING, so a parallel decline, leave or block wins cleanly.
      const joined = await tx.tripMember.updateMany({ where: { tripId, userId, status: 'PENDING' }, data: { status: 'MEMBER', lastReadAt: new Date() } });
      if (joined.count === 0) throw new ConflictException('This request is no longer available');
      // The 6th seat: nobody else can get in, so the rest of the requests are answered now.
      const declined = members.length + 1 >= MAX_GROUP_MEMBERS ? await tx.tripMember.updateManyAndReturn({ where: { tripId, status: 'PENDING' }, data: { status: 'DECLINED' }, select: { userId: true } }) : [];
      return { kind: 'approved' as const, trip, declined: declined.map((entry) => entry.userId) };
    });

    if (outcome.kind === 'declined') {
      await announceGroupChanges(this.prisma, this.realtime, [{ tripId, userId }]);
      throw new ConflictException('This request is no longer available');
    }
    const { trip, declined } = outcome;
    await announceGroupChanges(this.prisma, this.realtime, [{ tripId, userId }, ...declined.map((id) => ({ tripId, userId: id }))]);
    this.push.notify([userId], {
      title: "You're in",
      body: `${firstName(trip.owner.name)} added you to the ${trip.destCity.name} group`,
      url: `groups/${tripId}`,
      tag: `group-${tripId}`,
    });
    if (declined.length > 0) this.push.notify(declined, { title: 'Join request', body: `The ${trip.destCity.name} group is now full`, url: 'requests', tag: `group-${tripId}` });
  }

  async decline(hostId: string, tripId: string, userId: string) {
    const trip = await this.requireHostedTrip(this.prisma, hostId, tripId);
    const declined = await this.prisma.tripMember.updateMany({ where: { tripId, userId, status: 'PENDING' }, data: { status: 'DECLINED' } });
    if (declined.count === 0) throw new ConflictException('This request is no longer available');
    await announceGroupChanges(this.prisma, this.realtime, [{ tripId, userId }]);
    this.push.notify([userId], { title: 'Join request', body: `Your request to join the ${trip.destCity.name} trip was not accepted`, url: 'requests', tag: `group-${tripId}` });
  }

  // A member leaves, or a requester withdraws. Final for this group.
  async leave(userId: string, tripId: string) {
    const statuses = { in: ['MEMBER', 'PENDING'] as ('MEMBER' | 'PENDING')[] };
    const ended = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group:${tripId}`}))`;
      const row = await tx.tripMember.findFirst({ where: { tripId, userId, status: statuses }, include: { trip: { select: { ownerId: true } } } });
      if (!row) throw new NotFoundException('Group not found');
      if (row.trip.ownerId === userId) throw new BadRequestException('As the host, close the trip to end the group');
      await tx.tripMember.updateMany({ where: { tripId, userId, status: statuses }, data: { status: 'LEFT' } });
      return endShares(tx, { audience: 'GROUP', tripId, ownerId: userId });
    });
    await announceEnded(this.prisma, this.realtime, ended);
    await announceGroupChanges(this.prisma, this.realtime, [{ tripId, userId }]);
  }

  async remove(hostId: string, tripId: string, userId: string) {
    const ended = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group:${tripId}`}))`;
      await this.requireHostedTrip(tx, hostId, tripId);
      if (userId === hostId) throw new BadRequestException('You cannot remove yourself');
      const removed = await tx.tripMember.updateMany({ where: { tripId, userId, status: 'MEMBER' }, data: { status: 'REMOVED' } });
      if (removed.count === 0) throw new ConflictException('This person is not in the group');
      return endShares(tx, { audience: 'GROUP', tripId, ownerId: userId });
    });
    await announceEnded(this.prisma, this.realtime, ended);
    await announceGroupChanges(this.prisma, this.realtime, [{ tripId, userId }]);
  }

  async listMessages(userId: string, tripId: string, query: { before?: string; limit: number }) {
    const row = await this.requireMember(this.prisma, userId, tripId);
    this.requireNotEnded(row);

    let olderThan: Prisma.GroupMessageWhereInput = {};
    if (query.before) {
      // The cursor must belong to this group, so ids from other chats are not accepted.
      const cursor = await this.prisma.groupMessage.findFirst({ where: { id: query.before, tripId }, select: { id: true, createdAt: true } });
      if (!cursor) throw new BadRequestException('Unknown message');
      olderThan = { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] };
    }
    const newestFirst = await this.prisma.groupMessage.findMany({
      // Messages of people with a block with me are not shown to me (BR-12).
      where: { tripId, sender: notBlockedWith(userId), ...olderThan },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit,
    });
    await this.prisma.tripMember.updateMany({ where: { tripId, userId, status: 'MEMBER' }, data: { lastReadAt: new Date() } });
    return newestFirst.reverse().map(messageView);
  }

  async sendMessage(userId: string, tripId: string, body: string) {
    const { message, recipients, claimed, row } = await this.prisma.$transaction(async (tx) => {
      // The first lock is the one 1:1 chat takes (requests.service.ts, sendMessage): both counts below fall under one limit. Keep the two strings equal.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`messages:${userId}`}))`;
      // The group lock orders sends against removals and approvals, and keeps two sends from claiming the same push.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group:${tripId}`}))`;
      const row = await this.requireMember(tx, userId, tripId);
      this.requireNotEnded(row);

      const since = new Date(Date.now() - MINUTE_MS);
      const [oneToOne, group] = await Promise.all([
        tx.message.count({ where: { senderId: userId, createdAt: { gte: since } } }),
        tx.groupMessage.count({ where: { senderId: userId, createdAt: { gte: since } } }),
      ]);
      if (oneToOne + group >= MAX_MESSAGES_PER_MINUTE) throw new HttpException('You are sending messages too fast', HttpStatus.TOO_MANY_REQUESTS);

      const created = await tx.groupMessage.create({ data: { tripId, senderId: userId, body } });
      await tx.tripMember.updateMany({ where: { tripId, userId }, data: { lastReadAt: new Date() } });
      // Current members without a block with the sender, the sender included (for their other tabs).
      const members = await tx.tripMember.findMany({ where: { tripId, status: 'MEMBER', user: notBlockedWith(userId) }, select: { userId: true } });
      const recipients = members.map((member) => member.userId);
      const others = recipients.filter((id) => id !== userId);
      // One conditional UPDATE claims the push, so parallel sends cannot push the same person twice.
      // The quiet window lives in Postgres, so it survives restarts and Render sleeps.
      const claimed =
        others.length === 0
          ? []
          : await tx.$queryRaw<{ userId: string }[]>`
              UPDATE "TripMember" SET "lastPushedAt" = ${new Date()}
              WHERE "tripId" = ${tripId} AND "userId" = ANY(${others}::text[])
                AND ("lastPushedAt" IS NULL OR ("lastPushedAt" < ${new Date(Date.now() - PUSH_QUIET_MS)} AND "lastReadAt" >= "lastPushedAt"))
              RETURNING "userId"`;
      return { message: messageView(created), recipients, claimed: claimed.map((entry) => entry.userId), row };
    });

    this.realtime.emit(recipients, 'group-message', { tripId, message });
    // First name and destination only: a push can be read on a lock screen.
    if (claimed.length > 0) {
      this.push.notify(claimed, { title: `${row.trip.destCity.name} group`, body: `${firstName(row.user.name)} sent a message`, url: `groups/${tripId}`, tag: `group-${tripId}` });
    }
    return message;
  }

  // Someone with no MEMBER row (a stranger, or a person who left, was declined or removed) gets the same 404 as for an unknown group.
  private async requireMember(db: Db, userId: string, tripId: string) {
    const row = await db.tripMember.findFirst({ where: { tripId, userId, status: 'MEMBER' }, include: withTrip });
    if (!row) throw new NotFoundException('Group not found');
    return row;
  }

  private async requireHostedTrip(db: Db, hostId: string, tripId: string) {
    const trip = await db.trip.findFirst({ where: { id: tripId, ownerId: hostId, isGroup: true }, include: { destCity: true, owner: { select: { name: true } } } });
    if (!trip) throw new NotFoundException('Group not found');
    return trip;
  }

  private requireNotEnded(row: MemberRow) {
    if (row.trip.status === TripStatus.CLOSED) throw new ForbiddenException('This group has ended');
  }

  // The fields every group view shares. The counts differ per view, so the callers add them.
  private async itemOf(viewerId: string, row: MemberRow) {
    const { trip } = row;
    return {
      tripId: trip.id,
      trip: { sourceCity: cityView(trip.sourceCity), destCity: cityView(trip.destCity), dateFrom: isoDate(trip.dateFrom), dateTo: isoDate(trip.dateTo), dateFlex: trip.dateFlex, includeNearby: trip.includeNearby, mode: trip.mode },
      host: { id: trip.owner.id, name: trip.owner.name, photoUrl: await this.storage.createViewUrl(trip.owner.photoKey, trip.owner.photoEtag) },
      myStatus: row.status as 'MEMBER' | 'PENDING',
      isHost: trip.ownerId === viewerId,
      ended: trip.status === TripStatus.CLOSED,
    };
  }

  // Messages after my last read, not mine, not from people with a block with me; at most UNREAD_CAP shown.
  private async unreadCounts(userId: string, tripIds: string[]) {
    const rows = await this.prisma.$queryRaw<{ tripId: string; unread: number }[]>`
      SELECT m."tripId", LEAST(count(*), ${UNREAD_CAP})::int AS unread
      FROM "GroupMessage" m
      JOIN "TripMember" tm ON tm."tripId" = m."tripId" AND tm."userId" = ${userId}
      WHERE m."tripId" = ANY(${tripIds}::text[]) AND m."createdAt" > tm."lastReadAt" AND m."senderId" <> ${userId} AND m."deletedAt" IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM "Block" b
          WHERE (b."blockerId" = ${userId} AND b."blockedId" = m."senderId") OR (b."blockerId" = m."senderId" AND b."blockedId" = ${userId}))
      GROUP BY m."tripId"`;
    return new Map(rows.map((row) => [row.tripId, row.unread]));
  }

  // The newest message I may see in each group, in one query (the (tripId, createdAt, id) index serves each lookup).
  private async lastMessages(userId: string, tripIds: string[]) {
    const rows = await this.prisma.$queryRaw<(MessageRow & { tripId: string })[]>`
      SELECT t.id AS "tripId", m.* FROM unnest(${tripIds}::text[]) AS t(id)
      CROSS JOIN LATERAL (
        SELECT g.id, g."senderId", g.body, g."createdAt", g."deletedAt" FROM "GroupMessage" g
        WHERE g."tripId" = t.id
          AND NOT EXISTS (
            SELECT 1 FROM "Block" b
            WHERE (b."blockerId" = ${userId} AND b."blockedId" = g."senderId") OR (b."blockerId" = g."senderId" AND b."blockedId" = ${userId}))
        ORDER BY g."createdAt" DESC, g.id DESC LIMIT 1
      ) m`;
    return new Map(rows.map((row) => [row.tripId, row]));
  }
}
