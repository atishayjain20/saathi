import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ReportsService } from '../reports/reports.service';
import { StorageService } from '../storage/storage.service';
import { shortDate, todayIST } from '../trips/dates';
import { UploadUrlDto } from '../users/dto';
import { ReportPhotoDto } from './album.dto';
import { scopeId } from './kharcha.service';
import { PlanService, Scope } from './plan.service';

export const MAX_PHOTOS_PER_PERSON = 30;

type Db = Prisma.TransactionClient | PrismaService;

// The photos of one match or one group trip, for the people who may open it (the plan's access rules: stranger, block and leaver get 404).
// Photos open on the trip start date and stay open after the match or group ended: post-trip is the main use.
@Injectable()
export class AlbumService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plan: PlanService,
    private readonly storage: StorageService,
    private readonly reports: ReportsService,
    private readonly realtime: RealtimeService,
  ) {}

  async list(userId: string, scope: Scope) {
    const { participants, readOnlyReason } = await this.plan.access(this.prisma, userId, scope);
    const opensOn = await this.startDate(this.prisma, scope);
    const [rows, myCount] = await Promise.all([
      this.prisma.albumPhoto.findMany({
        where: { ...scope, uploader: visibleUploader(userId, participants) },
        include: { uploader: { select: { name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.albumPhoto.count({ where: { ...scope, uploaderId: userId } }),
    ]);
    // A file that is gone or was replaced after upload has no link; it is left out.
    const photos = (await Promise.all(rows.map((row) => this.view(userId, row, row.uploader.name)))).filter((photo) => photo.url !== null);
    return {
      ended: readOnlyReason !== null,
      opensOn: opensOn.toISOString().slice(0, 10),
      canUpload: !isBefore(opensOn) && myCount < MAX_PHOTOS_PER_PERSON,
      myCount,
      max: MAX_PHOTOS_PER_PERSON,
      photos,
    };
  }

  async uploadUrl(userId: string, scope: Scope, dto: UploadUrlDto) {
    await this.plan.access(this.prisma, userId, scope);
    assertOpen(await this.startDate(this.prisma, scope));
    await assertRoom(this.prisma, scope, userId);
    return this.storage.createUploadUrl('albums', userId, dto.contentType, dto.contentLength);
  }

  // The count is checked under the lock, so two parallel confirms cannot both pass the limit.
  async confirm(userId: string, scope: Scope, key: string) {
    const row = await this.write(userId, scope, async (tx) => {
      assertOpen(await this.startDate(tx, scope));
      await assertRoom(tx, scope, userId);
      // Keys are random and only issued under the sender's own albums/ prefix.
      if (!new RegExp(`^albums/${userId}/[0-9a-f-]{36}\\.(jpg|png|webp)$`).test(key)) throw new BadRequestException('Unknown upload key');
      const etag = await this.storage.assertImageUploaded(key);
      return tx.albumPhoto.create({ data: { ...scope, uploaderId: userId, key, etag }, include: { uploader: { select: { name: true } } } });
    }).catch((error: unknown) => {
      if ((error as { code?: string }).code === 'P2002') throw new ConflictException('This photo is already in an album');
      throw error;
    });
    return this.view(userId, row, row.uploader.name);
  }

  // Repeating a delete is safe: a photo that is already gone is not an error.
  async remove(userId: string, scope: Scope, photoId: string) {
    const deleted = await this.write(userId, scope, async (tx) => {
      const photo = await tx.albumPhoto.findFirst({ where: { id: photoId, ...scope } });
      if (!photo) return null;
      if (photo.uploaderId !== userId) throw new ForbiddenException('Only the person who added this photo can delete it');
      await tx.albumPhoto.delete({ where: { id: photo.id } });
      return photo;
    });
    // After the commit: a storage failure must not undo the delete.
    if (deleted) await this.storage.deleteFile(deleted.key);
  }

  async report(userId: string, scope: Scope, photoId: string, dto: ReportPhotoDto) {
    const { participants } = await this.plan.access(this.prisma, userId, scope);
    const photo = await this.prisma.albumPhoto.findFirst({ where: { id: photoId, ...scope, uploader: visibleUploader(userId, participants) } });
    if (!photo) throw new NotFoundException('Photo not found');
    if (photo.uploaderId === userId) throw new BadRequestException('You cannot report your own photo');
    return this.reports.create(userId, { reportedUserId: photo.uploaderId, reason: dto.reason, details: dto.details }, photo.id);
  }

  // Writes of one person to one album run one after the other. The people hear about it after the commit: a thin event, no push and no chat line.
  private async write<T>(userId: string, scope: Scope, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const { result, participants } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`album:${scopeId(scope)}:${userId}`}))`;
      const { participants } = await this.plan.access(tx, userId, scope);
      return { result: await run(tx), participants };
    });
    this.realtime.emit(participants, 'album-updated', { requestId: 'requestId' in scope ? scope.requestId : null, tripId: 'tripId' in scope ? scope.tripId : null });
    return result;
  }

  // For a match the date of the trip it was made on; for a group the group trip's. A flexible trip's date is its window start.
  private async startDate(db: Db, scope: Scope) {
    const trip =
      'requestId' in scope
        ? (await db.request.findUniqueOrThrow({ where: { id: scope.requestId }, select: { trip: { select: { dateFrom: true } } } })).trip
        : await db.trip.findUniqueOrThrow({ where: { id: scope.tripId }, select: { dateFrom: true } });
    return trip.dateFrom;
  }

  private async view(viewerId: string, row: { id: string; uploaderId: string; key: string; etag: string; createdAt: Date }, uploaderName: string | null) {
    return {
      id: row.id,
      uploaderId: row.uploaderId,
      uploaderName,
      mine: row.uploaderId === viewerId,
      url: await this.storage.createViewUrl(row.key, row.etag),
      createdAt: row.createdAt.toISOString(),
    };
  }
}

// Whose photos the viewer sees: current participants only (a leaver's photos leave the album), not banned, and with no block either way.
const visibleUploader = (viewerId: string, participants: string[]): Prisma.UserWhereInput => ({ id: { in: participants }, bannedAt: null, ...notBlockedWith(viewerId) });

const isBefore = (dateFrom: Date) => todayIST() < dateFrom.toISOString().slice(0, 10);

function assertOpen(dateFrom: Date) {
  if (isBefore(dateFrom)) throw new ForbiddenException(`Photos open on ${shortDate(dateFrom)}`);
}

async function assertRoom(db: Db, scope: Scope, userId: string) {
  if ((await db.albumPhoto.count({ where: { ...scope, uploaderId: userId } })) >= MAX_PHOTOS_PER_PERSON) {
    throw new ConflictException(`You can add up to ${MAX_PHOTOS_PER_PERSON} photos to an album`);
  }
}
