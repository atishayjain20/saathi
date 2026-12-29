import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { LocationShare, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { sha256 } from '../auth/token.service';
import { isBlockedBetween, notBlockedWith } from '../blocks/block-filter';
import { PrismaService } from '../prisma/prisma.service';
import { firstName, PushService } from '../push/push.service';
import { RealtimeService } from '../realtime/realtime.service';
import { PointDto, StartShareDto, ViewSharesQueryDto } from './dto';
import { announceEnded, audienceOf, endShares } from './location-lifecycle';

const HOUR_MS = 3_600_000;
const MAX_ACTIVE_SHARES = 3;
// A point closer than this to the stored one is accepted but not written, so a chatty phone cannot flood the table.
const MIN_POINT_GAP_MS = 10_000;
const MAX_SECRET_LENGTH = 100;
const secret = () => randomBytes(32).toString('base64url');
const round5 = (value: number) => Math.round(value * 1e5) / 1e5;

type Db = Pick<Prisma.TransactionClient, 'request' | 'tripMember' | 'block' | 'user' | 'locationShare'>;

const shareView = (share: LocationShare) => ({
  id: share.id,
  audience: share.audience,
  requestId: share.requestId,
  tripId: share.tripId,
  expiresAt: share.expiresAt.toISOString(),
  pointAt: share.pointAt?.toISOString() ?? null,
});

// What a viewer gets: where the owner is, never the secrets or the target.
const viewerShare = (share: LocationShare) => ({
  id: share.id,
  ownerId: share.ownerId,
  lat: share.lat,
  lng: share.lng,
  accuracyM: share.accuracyM,
  pointAt: share.pointAt?.toISOString() ?? null,
  expiresAt: share.expiresAt.toISOString(),
});

// A share is only visible while its owner has a live account.
const liveOwner = { bannedAt: null, deletedAt: null } as const;

// Nothing here logs a coordinate, a token or a key: errors are turned into fixed messages before they can reach the logger.
@Injectable()
export class LocationService implements OnModuleInit {
  private readonly logger = new Logger(LocationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly push: PushService,
  ) {}

  // Render sleeps, so there is no timer: expired rows go on every wake, on each start and on each "mine" read. Reads already hide expired rows.
  async onModuleInit() {
    try {
      await this.sweep();
    } catch {
      this.logger.warn('Could not remove expired location shares');
    }
  }

  sweep(db: Pick<Prisma.TransactionClient, 'locationShare'> = this.prisma) {
    return db.locationShare.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  }

  async start(ownerId: string, dto: StartShareDto) {
    const expected = dto.audience === 'MATCH' ? ['requestId'] : dto.audience === 'GROUP' ? ['tripId'] : [];
    const given = (['requestId', 'tripId'] as const).filter((key) => dto[key] !== undefined);
    if (given.join() !== expected.join()) throw new BadRequestException(`${dto.audience} needs ${expected.join() || 'no target'}`);

    const deviceKey = secret();
    const linkToken = dto.audience === 'LINK' ? secret() : undefined;
    const { share, replaced, ownerName } = await this.prisma.$transaction(async (tx) => {
      // The lock makes "count, then create" atomic per person, so parallel starts cannot pass the limit of 3.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`location:${ownerId}`}))`;
      await this.sweep(tx);
      await this.requireTarget(tx, ownerId, dto);
      // One share per person and target: starting again replaces the old one.
      const replaced = await endShares(tx, { ownerId, audience: dto.audience, requestId: dto.requestId ?? null, tripId: dto.tripId ?? null });
      if ((await tx.locationShare.count({ where: { ownerId } })) >= MAX_ACTIVE_SHARES) throw new ConflictException('You can share with up to 3 at a time');
      const share = await tx.locationShare.create({
        data: {
          ownerId,
          audience: dto.audience,
          requestId: dto.requestId,
          tripId: dto.tripId,
          deviceKeyHash: sha256(deviceKey),
          linkTokenHash: linkToken ? sha256(linkToken) : undefined,
          expiresAt: new Date(Date.now() + dto.durationHours * HOUR_MS),
        },
      });
      const owner = await tx.user.findUnique({ where: { id: ownerId }, select: { name: true } });
      return { share, replaced, ownerName: owner?.name };
    });

    await announceEnded(this.prisma, this.realtime, replaced);
    await this.announce(share, { name: ownerName });
    // The raw secrets leave the server only here, once.
    return { share: shareView(share), deviceKey, ...(linkToken && { linkToken }) };
  }

  async mine(ownerId: string) {
    await this.sweep();
    const shares = await this.prisma.locationShare.findMany({ where: { ownerId }, orderBy: { createdAt: 'asc' } });
    return shares.map(shareView);
  }

  // The shares in one chat or group that this person may see. Anyone outside it gets the same 404 as for an unknown id.
  async listFor(viewerId: string, query: ViewSharesQueryDto) {
    if ((query.requestId === undefined) === (query.tripId === undefined)) throw new BadRequestException('Give requestId or tripId');
    const now = new Date();
    if (query.requestId) {
      const request = await this.prisma.request.findFirst({
        where: { id: query.requestId, OR: [{ fromUserId: viewerId }, { toUserId: viewerId }] },
        select: { status: true, fromUserId: true, toUserId: true },
      });
      if (!request) throw new NotFoundException('Request not found');
      // The match ended or a block exists: nobody may see these any more, so they go now.
      if (request.status !== 'ACCEPTED' || (await isBlockedBetween(this.prisma, request.fromUserId, request.toUserId))) {
        await this.drop({ audience: 'MATCH', requestId: query.requestId });
        return [];
      }
      const shares = await this.prisma.locationShare.findMany({
        where: { audience: 'MATCH', requestId: query.requestId, ownerId: { not: viewerId }, expiresAt: { gt: now }, owner: liveOwner },
      });
      return shares.map(viewerShare);
    }

    const tripId = query.tripId!;
    const member = await this.prisma.tripMember.findFirst({
      where: { tripId, userId: viewerId, status: 'MEMBER', trip: { isGroup: true } },
      select: { trip: { select: { status: true } } },
    });
    if (!member) throw new NotFoundException('Group not found');
    if (member.trip.status !== 'OPEN') {
      await this.drop({ audience: 'GROUP', tripId });
      return [];
    }
    const shares = await this.prisma.locationShare.findMany({
      where: {
        audience: 'GROUP',
        tripId,
        ownerId: { not: viewerId },
        expiresAt: { gt: now },
        // Still a member, and no block with the viewer in either direction.
        owner: { ...liveOwner, ...notBlockedWith(viewerId), tripMemberships: { some: { tripId, status: 'MEMBER' } } },
      },
    });
    return shares.map(viewerShare);
  }

  // Only the owner stops a share here; someone else's id changes nothing. Repeating it is fine.
  async stop(ownerId: string, shareId: string) {
    await this.drop({ id: shareId, ownerId });
  }

  // The "Stop" button in the Android notification, which has no login, only the device key.
  // A wrong key and an id that is gone give the same quiet 204, so a person who only knows an old id cannot tell whether the owner still shares.
  async end(shareId: string, key: string | undefined) {
    if (!this.validKey(key)) throw new NotFoundException();
    await this.drop({ id: shareId, deviceKeyHash: sha256(key) });
  }

  async point(shareId: string, key: string | undefined, dto: PointDto) {
    if (!this.validKey(key)) throw new NotFoundException();
    // A wrong key and an id that is gone give the same 410 (see end).
    const share = await this.byId(shareId);
    if (!share || sha256(key) !== share.deviceKeyHash) throw new GoneException();
    // The audience rule again on every point: a hook that was missed cannot leak a location, it only delays the deletion.
    if (share.expiresAt <= new Date() || share.owner.bannedAt || share.owner.deletedAt || !(await this.stillAllowed(this.prisma, share))) {
      await this.drop({ id: share.id });
      throw new GoneException();
    }

    // A fix cannot be from the future, and an older one than the stored point or one right after it is not worth a write.
    const at = new Date(Math.min(new Date(dto.at).getTime(), Date.now()));
    if (share.pointAt && at.getTime() - share.pointAt.getTime() < MIN_POINT_GAP_MS) return;
    const latest = { lat: round5(dto.lat), lng: round5(dto.lng), accuracyM: dto.accuracyM, pointAt: at };
    let written: { count: number };
    try {
      written = await this.prisma.locationShare.updateMany({ where: { id: share.id, OR: [{ pointAt: null }, { pointAt: { lt: at } }] }, data: latest });
    } catch {
      // The database error text can carry the values of the failed write, so it is not allowed to reach the logs.
      throw new ServiceUnavailableException();
    }
    if (written.count === 0) return;
    await this.announce({ ...share, ...latest });
  }

  async viewByLink(token: string | undefined) {
    if (!this.validKey(token)) throw new NotFoundException();
    const share = await this.prisma.locationShare.findUnique({ where: { linkTokenHash: sha256(token) }, include: { owner: { select: { name: true, bannedAt: true, deletedAt: true } } } });
    if (!share) throw new NotFoundException();
    if (share.owner.bannedAt || share.owner.deletedAt) {
      await this.drop({ id: share.id });
      throw new NotFoundException();
    }
    if (share.expiresAt <= new Date()) throw new NotFoundException();
    return { firstName: firstName(share.owner.name), lat: share.lat, lng: share.lng, accuracyM: share.accuracyM, pointAt: share.pointAt?.toISOString() ?? null, expiresAt: share.expiresAt.toISOString() };
  }

  private validKey(key: string | undefined): key is string {
    return typeof key === 'string' && key.length > 0 && key.length <= MAX_SECRET_LENGTH;
  }

  private byId(id: string) {
    return this.prisma.locationShare.findUnique({ where: { id }, include: { owner: { select: { bannedAt: true, deletedAt: true } } } });
  }

  // Deletes the matching shares and tells their audience.
  private async drop(where: Prisma.LocationShareWhereInput) {
    const ended = await endShares(this.prisma, where);
    await announceEnded(this.prisma, this.realtime, ended);
  }

  // The audience rule for a share that already exists: the owner is live, and the chat or group still allows it.
  private async stillAllowed(db: Db, share: Pick<LocationShare, 'audience' | 'ownerId' | 'requestId' | 'tripId'>) {
    if (share.audience === 'MATCH') {
      const request = await db.request.findFirst({
        where: { id: share.requestId ?? '', status: 'ACCEPTED', OR: [{ fromUserId: share.ownerId }, { toUserId: share.ownerId }] },
        select: { fromUserId: true, toUserId: true },
      });
      return request !== null && !(await isBlockedBetween(db, request.fromUserId, request.toUserId));
    }
    if (share.audience === 'GROUP') {
      const member = await db.tripMember.findFirst({ where: { tripId: share.tripId ?? '', userId: share.ownerId, status: 'MEMBER', trip: { isGroup: true, status: 'OPEN' } }, select: { userId: true } });
      return member !== null;
    }
    return true;
  }

  private async requireTarget(tx: Db, ownerId: string, dto: StartShareDto) {
    if (dto.audience === 'MATCH') {
      const request = await tx.request.findFirst({
        where: { id: dto.requestId, OR: [{ fromUserId: ownerId }, { toUserId: ownerId }] },
        select: { status: true, fromUserId: true, toUserId: true },
      });
      if (!request) throw new NotFoundException('Request not found');
      if (request.status !== 'ACCEPTED') throw new ForbiddenException('This chat is closed');
      if (await isBlockedBetween(tx, request.fromUserId, request.toUserId)) throw new NotFoundException('Request not found');
    } else if (dto.audience === 'GROUP') {
      const member = await tx.tripMember.findFirst({
        where: { tripId: dto.tripId, userId: ownerId, status: 'MEMBER', trip: { isGroup: true } },
        select: { trip: { select: { status: true } } },
      });
      if (!member) throw new NotFoundException('Group not found');
      if (member.trip.status !== 'OPEN') throw new ForbiddenException('This group has ended');
    }
  }

  // After the commit, never throws: the share exists, and the viewer's page also loads it on open.
  // `starter` is given only when the share starts: that is the one time the audience is pushed.
  private async announce(share: LocationShare, starter?: { name: string | null | undefined }) {
    try {
      const people = await audienceOf(this.prisma, share, true);
      if (people.length === 0) return;
      this.realtime.emit(people, 'location-updated', { share: viewerShare(share), requestId: share.requestId, tripId: share.tripId });
      if (starter) {
        this.push.notify(people, {
          title: 'Live location',
          body: `${firstName(starter.name)} is sharing live location`,
          url: share.requestId ? `chat/${share.requestId}` : `groups/${share.tripId}`,
          tag: `location-${share.id}`,
        });
      }
    } catch {
      this.logger.warn('Location update not announced');
    }
  }
}
