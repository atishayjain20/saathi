import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IdType, Prisma, ReportStatus, VerificationStatus } from '@prisma/client';
import { idFingerprint, KEEP_DELETED_ID_FINGERPRINT_DAYS } from '../common/id-fingerprint';
import { announceGroupChanges, GroupChange, leaveGroups } from '../groups/group-lifecycle';
import { announceEnded, EndedShare, endSharesOfUsers } from '../location/location-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { PushService } from '../push/push.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';
import { selfiePoseText } from '../users/selfie-poses';
import { ResolveReportDto, ResolveReviewDto } from './dto';

const LIST_LIMIT = 50;
const BANNED_LIST_LIMIT = 100;
const REVIEW_LIST_LIMIT = 100;
// Ratings up to this many stars wait for an admin to look at them.
const LOW_STARS = 2;
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

// Who a ban reached: every user id banned, and the group memberships that changed with it.
type Banned = { ids: string[]; groups: GroupChange[]; ended: EndedShare[] };
const nobody: Banned = { ids: [], groups: [], ended: [] };

const bannedPhoneKeys = (user: { phone: string | null; phoneHash: string | null }) => [
  ...(user.phone ? [{ phone: user.phone }] : []),
  ...(user.phoneHash ? [{ phoneHash: user.phoneHash }] : []),
];

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
    private readonly push: PushService,
  ) {}

  // The admin's own ID is left out: nobody approves themselves.
  async listVerifications(adminId: string, status: 'PENDING' | 'APPROVED' | 'REJECTED') {
    const users = await this.prisma.user.findMany({
      where: { verificationStatus: status, id: { not: adminId } },
      orderBy: { idSubmittedAt: 'asc' },
      take: LIST_LIMIT,
      include: { homeCity: true },
    });
    const duplicates = await this.findDuplicates(users);
    return Promise.all(
      users.map(async (user) => ({
        userId: user.id,
        name: user.name,
        dob: user.dob ? user.dob.toISOString().slice(0, 10) : null,
        age: user.dob ? ageOn(user.dob) : null,
        gender: user.gender,
        homeCity: user.homeCity && { id: user.homeCity.id, name: user.homeCity.name, state: user.homeCity.state },
        photoUrl: await this.storage.createViewUrl(user.photoKey, user.photoEtag),
        idType: user.idType,
        idNumberMasked: user.idNumberMasked,
        submittedAt: user.idSubmittedAt?.toISOString() ?? null,
        // Sent back with the decision, so it only applies to what the admin actually saw.
        updatedAt: user.updatedAt.toISOString(),
        // Null for an ID sent before selfies were required.
        selfie: user.selfieKey && user.selfiePose ? { pose: user.selfiePose, poseText: selfiePoseText(user.selfiePose) } : null,
        duplicates: duplicates.get(user.id)!,
      })),
    );
  }

  async idImageUrl(adminId: string, userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.idImageKey) throw new NotFoundException('No ID image for this user');

    // Throws 409 if a file is no longer the one the user submitted; then nothing is logged or returned.
    const url = await this.storage.createAdminViewUrl(user.idImageKey, user.idImageEtag);
    const selfieUrl = user.selfieKey ? await this.storage.createAdminViewUrl(user.selfieKey, user.selfieEtag) : null;
    // One entry covers both images: the selfie is part of the same view.
    await this.prisma.auditLog.create({
      data: { adminId, action: 'ID_IMAGE_VIEWED', targetUserId: userId, details: { idImageKey: user.idImageKey, selfieKey: user.selfieKey } },
    });
    return { url, selfieUrl };
  }

  async approve(adminId: string, userId: string, seenUpdatedAt: string) {
    const user = await this.requirePendingForReview(adminId, userId);
    if (!user.idImageKey) throw new ConflictException('No ID image to check');
    await this.storage.assertImageUnchanged(user.idImageKey, user.idImageEtag);
    // IDs sent before selfies were required have none.
    if (user.selfieKey) await this.storage.assertImageUnchanged(user.selfieKey, user.selfieEtag);

    // The admin must have opened the ID (as it is now) before approving it.
    const viewed = await this.prisma.auditLog.findFirst({
      where: {
        adminId,
        targetUserId: userId,
        action: 'ID_IMAGE_VIEWED',
        // Any change to the profile since the view (name, photo, ...) means the admin has to look again.
        createdAt: { gte: user.updatedAt },
      },
      select: { id: true },
    });
    if (!viewed) throw new ConflictException('View the ID before approving');

    // An approval that went ahead despite a duplicate warning says so in the log.
    const { sameIdAccounts, matchesBannedId } = (await this.findDuplicates([user])).get(userId)!;
    const details = sameIdAccounts.length > 0 || matchesBannedId ? { sameIdAs: sameIdAccounts.map((a) => a.userId), matchesBannedId } : undefined;
    await this.decide(adminId, userId, seenUpdatedAt, { verificationStatus: VerificationStatus.APPROVED, rejectionReason: null }, { action: 'ID_APPROVED', details });
    this.push.notify([userId], { title: 'Your ID is verified', body: "You can now like travellers' trips.", url: 'search', tag: 'verification' });
  }

  async reject(adminId: string, userId: string, reason: string, seenUpdatedAt: string) {
    await this.requirePendingForReview(adminId, userId);
    await this.decide(
      adminId,
      userId,
      seenUpdatedAt,
      { verificationStatus: VerificationStatus.REJECTED, rejectionReason: reason },
      { action: 'ID_REJECTED', details: { reason } },
    );
    // The reason stays in the app: it is shown there, not on a lock screen.
    this.push.notify([userId], { title: 'Your ID needs another look', body: 'Open Saathi to see why and try again.', url: 'verify', tag: 'verification' });
  }

  async ban(adminId: string, userId: string, reason: string) {
    await this.afterBan(await this.prisma.$transaction((tx) => this.banUser(tx, adminId, userId, reason)));
  }

  async unban(adminId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new NotFoundException('User not found');
      if (!user.bannedAt) throw new ConflictException('User is not banned');
      await tx.user.update({ where: { id: userId }, data: { bannedAt: null, banReason: null, bannedIdFingerprint: null } });
      const keys = bannedPhoneKeys(user);
      if (keys.length > 0) await tx.bannedPhone.deleteMany({ where: { OR: keys } });
      await tx.auditLog.create({ data: { adminId, action: 'USER_UNBANNED', targetUserId: userId } });
    });
  }

  async listBanned() {
    const users = await this.prisma.user.findMany({
      where: { bannedAt: { not: null } },
      orderBy: { bannedAt: 'desc' },
      take: BANNED_LIST_LIMIT,
    });
    return Promise.all(
      users.map(async (user) => ({
        id: user.id,
        name: user.name,
        photoUrl: await this.storage.createViewUrl(user.photoKey, user.photoEtag),
        bannedAt: user.bannedAt?.toISOString() ?? null,
        banReason: user.banReason,
      })),
    );
  }

  async listReports(status: ReportStatus) {
    const reports = await this.prisma.report.findMany({
      where: { status },
      orderBy: { createdAt: 'asc' },
      take: LIST_LIMIT,
      include: {
        reporter: { select: { id: true, name: true } },
        reported: true,
        albumPhoto: { select: { key: true, etag: true } },
      },
    });
    return Promise.all(
      reports.map(async (report) => ({
        id: report.id,
        reason: report.reason,
        details: report.details,
        createdAt: report.createdAt.toISOString(),
        // The photo the report is about, if any. Null when it was deleted since or the file changed.
        albumPhotoUrl: report.albumPhoto ? await this.storage.createViewUrl(report.albumPhoto.key, report.albumPhoto.etag) : null,
        reporter: { id: report.reporter.id, name: report.reporter.name },
        reported: {
          id: report.reported.id,
          name: report.reported.name,
          photoUrl: await this.storage.createViewUrl(report.reported.photoKey, report.reported.photoEtag),
          verificationStatus: report.reported.verificationStatus,
          bannedAt: report.reported.bannedAt?.toISOString() ?? null,
        },
      })),
    );
  }

  async resolveReport(adminId: string, reportId: string, dto: ResolveReportDto) {
    const banned = await this.prisma.$transaction(async (tx) => {
      let result = nobody;
      const report = await tx.report.findUnique({ where: { id: reportId } });
      if (!report) throw new NotFoundException('Report not found');

      // Claims the report first. Of two admins resolving it at once, only one updates a row; the other gets 409.
      const claimed = await tx.report.updateMany({
        where: { id: reportId, status: ReportStatus.OPEN },
        data: {
          status: dto.action === 'BAN' ? ReportStatus.ACTIONED : ReportStatus.DISMISSED,
          resolutionNote: dto.note ?? null,
          resolvedAt: new Date(),
        },
      });
      if (claimed.count === 0) throw new ConflictException('Report is already resolved');

      if (dto.action === 'BAN') {
        result = await this.banUser(tx, adminId, report.reportedUserId, dto.note ?? `Banned after report ${report.id}`);
      }
      await tx.auditLog.create({
        data: {
          adminId,
          action: 'REPORT_RESOLVED',
          targetUserId: report.reportedUserId,
          details: { reportId, action: dto.action, note: dto.note ?? null },
        },
      });
      return result;
    });
    await this.afterBan(banned);
  }

  // Low ratings nobody has looked at yet, oldest first. Reviews about deleted accounts are left out.
  // shortcut: the queue scans Review; add an index on (checkedAt, stars) when reviews pass ~100k.
  async listReviews() {
    const reviews = await this.prisma.review.findMany({
      where: { stars: { lte: LOW_STARS }, checkedAt: null, reviewee: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
      take: REVIEW_LIST_LIMIT,
      include: {
        request: { select: { trip: { select: { destCity: { select: { name: true } }, dateFrom: true, dateTo: true, dateFlex: true } } } },
        reviewer: { select: { id: true, name: true } },
        reviewee: true,
      },
    });
    // A revenge rating: the person rated had reported the person who rated them.
    const reports = reviews.length
      ? await this.prisma.report.findMany({
          where: { OR: reviews.map((review) => ({ reporterId: review.revieweeId, reportedUserId: review.reviewerId })) },
          select: { reporterId: true, reportedUserId: true },
        })
      : [];
    const reported = new Set(reports.map((report) => `${report.reporterId}:${report.reportedUserId}`));
    return Promise.all(
      reviews.map(async (review) => ({
        id: review.id,
        stars: review.stars,
        comment: review.comment,
        createdAt: review.createdAt.toISOString(),
        trip: { destCity: review.request.trip.destCity.name, dateFrom: isoDate(review.request.trip.dateFrom), dateTo: isoDate(review.request.trip.dateTo), dateFlex: review.request.trip.dateFlex },
        reviewer: { id: review.reviewer.id, name: review.reviewer.name },
        reviewee: {
          id: review.reviewee.id,
          name: review.reviewee.name,
          photoUrl: await this.storage.createViewUrl(review.reviewee.photoKey, review.reviewee.photoEtag),
          verificationStatus: review.reviewee.verificationStatus,
          bannedAt: review.reviewee.bannedAt?.toISOString() ?? null,
        },
        revieweeReportedReviewer: reported.has(`${review.revieweeId}:${review.reviewerId}`),
      })),
    );
  }

  async resolveReview(adminId: string, reviewId: string, dto: ResolveReviewDto) {
    const banned = await this.prisma.$transaction(async (tx) => {
      let result = nobody;
      const review = await tx.review.findUnique({ where: { id: reviewId } });
      if (!review) throw new NotFoundException('Review not found');

      // Claims the review first. Of two admins deciding at once, only one updates a row; the other gets 409.
      const now = new Date();
      const claimed = await tx.review.updateMany({
        where: { id: reviewId, checkedAt: null },
        data: { checkedAt: now, hiddenAt: dto.action === 'HIDE' ? now : undefined },
      });
      if (claimed.count === 0) throw new ConflictException('Review is already checked');

      // The person rated is banned, not the author. The review stays: it is about them.
      if (dto.action === 'BAN') result = await this.banUser(tx, adminId, review.revieweeId, dto.note ?? `Banned after review ${review.id}`);
      await tx.auditLog.create({
        data: { adminId, action: 'REVIEW_RESOLVED', targetUserId: review.revieweeId, details: { reviewId, action: dto.action, note: dto.note ?? null } },
      });
      return result;
    });
    await this.afterBan(banned);
  }

  async auditLog(limit: number) {
    const entries = await this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
    // The log keeps no foreign key to users, so names are looked up; a deleted user shows a null name.
    // `deleted` tells a deleted admin apart from one who never set a profile name.
    const userIds = new Set<string>();
    for (const entry of entries) {
      userIds.add(entry.adminId);
      if (entry.targetUserId) userIds.add(entry.targetUserId);
    }
    const users = await this.prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true, deletedAt: true } });
    const nameById = new Map(users.map((user) => [user.id, user.name]));
    const liveIds = new Set(users.filter((user) => !user.deletedAt).map((user) => user.id));
    return entries.map((entry) => ({
      id: entry.id,
      adminId: entry.adminId,
      admin: { id: entry.adminId, name: nameById.get(entry.adminId) ?? null, deleted: !liveIds.has(entry.adminId) },
      action: entry.action,
      targetUserId: entry.targetUserId,
      target: entry.targetUserId ? { id: entry.targetUserId, name: nameById.get(entry.targetUserId) ?? null } : null,
      details: entry.details,
      createdAt: entry.createdAt.toISOString(),
    }));
  }

  private fingerprintOf(user: { idType: string | null; idNumberMasked: string | null; dob: Date | null }) {
    return idFingerprint(this.config.getOrThrow<string>('PHONE_HASH_SECRET'), user);
  }

  // Signs of a repeat or fake account, for the review queue. All are warnings: an admin still decides.
  private async findDuplicates(users: { id: string; phoneHash: string | null; idType: IdType | null; idNumberMasked: string | null; dob: Date | null }[]) {
    const withId = users.filter((user) => user.idType && user.idNumberMasked && user.dob);
    const hashes = [...new Set(users.flatMap((user) => (user.phoneHash ? [user.phoneHash] : [])))];
    const fingerprints = withId.map((user) => this.fingerprintOf(user)!);
    const [sameId, earlier, banned] = await Promise.all([
      withId.length === 0
        ? []
        : this.prisma.user.findMany({
            where: { deletedAt: null, OR: withId.map(({ idType, idNumberMasked, dob }) => ({ idType, idNumberMasked, dob })) },
            select: { id: true, name: true, verificationStatus: true, bannedAt: true, idType: true, idNumberMasked: true, dob: true },
          }),
      hashes.length === 0
        ? []
        : this.prisma.user.findMany({
            where: { phoneHash: { in: hashes }, deletedAt: { not: null } },
            select: { id: true, phoneHash: true, _count: { select: { reportsReceived: true } } },
          }),
      fingerprints.length === 0
        ? []
        : this.prisma.user.findMany({ where: { bannedIdFingerprint: { in: fingerprints } }, select: { id: true, bannedIdFingerprint: true } }),
    ]);
    return new Map(
      users.map((user) => {
        const fingerprint = this.fingerprintOf(user);
        const earlierOnNumber = earlier.filter((row) => row.id !== user.id && row.phoneHash === user.phoneHash);
        return [
          user.id,
          {
            sameIdAccounts: sameId
              .filter((row) => row.id !== user.id && row.idType === user.idType && row.idNumberMasked === user.idNumberMasked && row.dob?.getTime() === user.dob?.getTime())
              .map((row) => ({ userId: row.id, name: row.name, verificationStatus: row.verificationStatus, banned: row.bannedAt !== null })),
            earlierAccountsOnNumber: earlierOnNumber.length,
            earlierReports: earlierOnNumber.reduce((sum, row) => sum + row._count.reportsReceived, 0),
            matchesBannedId: fingerprint !== null && banned.some((row) => row.id !== user.id && row.bannedIdFingerprint === fingerprint),
          },
        ];
      }),
    );
  }

  private async requirePendingForReview(adminId: string, userId: string) {
    if (adminId === userId) throw new ForbiddenException('You cannot review your own ID');
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.verificationStatus !== VerificationStatus.PENDING) {
      throw new ConflictException('Only a PENDING verification can be approved or rejected');
    }
    return user;
  }

  // The write only happens if the profile is still PENDING and unchanged since the admin loaded it.
  // That also decides a race between two admins: the second one updates no row.
  private async decide(
    adminId: string,
    userId: string,
    seenUpdatedAt: string,
    data: Prisma.UserUpdateManyMutationInput,
    audit: { action: 'ID_APPROVED' | 'ID_REJECTED'; details?: Prisma.InputJsonValue },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: userId, verificationStatus: VerificationStatus.PENDING, updatedAt: new Date(seenUpdatedAt) },
        data,
      });
      if (updated.count === 0) throw new ConflictException('Profile changed, reload and check again');
      await tx.auditLog.create({ data: { adminId, targetUserId: userId, ...audit } });
    });
  }

  // After the commit: end the sockets of everyone banned, and tell the groups they left. The ban is not named to the members.
  private async afterBan({ ids, groups, ended }: Banned) {
    ids.forEach((id) => this.realtime.disconnectUser(id));
    await announceEnded(this.prisma, this.realtime, ended);
    await announceGroupChanges(this.prisma, this.realtime, groups);
  }

  // Banning also blocks the phone from signing up again and ends every session. Returns every user id banned and the group changes.
  private async banUser(tx: Prisma.TransactionClient, adminId: string, userId: string, reason: string): Promise<Banned> {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === 'ADMIN') throw new ConflictException('An admin cannot be banned');

    // A deleted account has no ID details left; the fingerprint taken at deletion stands in for 90 days, then moves to the banned column.
    const live = this.fingerprintOf(user);
    const kept =
      !live && user.deletedAt && user.deletedIdFingerprint && user.deletedAt.getTime() > Date.now() - KEEP_DELETED_ID_FINGERPRINT_DAYS * 86_400_000
        ? user.deletedIdFingerprint
        : null;
    const fingerprint = live ?? kept;
    await tx.user.update({
      where: { id: userId },
      data: {
        bannedAt: user.bannedAt ?? new Date(),
        banReason: reason,
        ...(fingerprint && { bannedIdFingerprint: fingerprint }),
        ...(kept && { deletedIdFingerprint: null }),
      },
    });
    // The number is banned by its digits and by its keyed hash. A deleted account has only the hash left.
    const keys = bannedPhoneKeys(user);
    if (keys.length > 0) {
      const entry = { ...(user.phone && { phone: user.phone }), ...(user.phoneHash && { phoneHash: user.phoneHash }), reason };
      const existing = await tx.bannedPhone.findFirst({ where: { OR: keys }, select: { id: true } });
      if (existing) await tx.bannedPhone.update({ where: { id: existing.id }, data: entry });
      else await tx.bannedPhone.create({ data: entry });
    }
    await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.auditLog.create({ data: { adminId, action: 'USER_BANNED', targetUserId: userId, details: { reason } } });

    // The same number may have signed up again after deleting the account: those live accounts are banned with it.
    const sameNumber = user.phoneHash
      ? await tx.user.findMany({
          where: { phoneHash: user.phoneHash, id: { not: userId }, deletedAt: null, bannedAt: null, role: { not: 'ADMIN' } },
          select: { id: true, idType: true, idNumberMasked: true, dob: true },
        })
      : [];
    const otherIds = sameNumber.map((other) => other.id);
    if (otherIds.length > 0) {
      await tx.user.updateMany({ where: { id: { in: otherIds } }, data: { bannedAt: new Date(), banReason: reason } });
      for (const other of sameNumber) {
        const otherFingerprint = this.fingerprintOf(other);
        if (otherFingerprint) await tx.user.update({ where: { id: other.id }, data: { bannedIdFingerprint: otherFingerprint } });
      }
      await tx.refreshToken.updateMany({ where: { userId: { in: otherIds }, revokedAt: null }, data: { revokedAt: new Date() } });
      for (const id of otherIds) {
        await tx.auditLog.create({ data: { adminId, action: 'USER_BANNED', targetUserId: id, details: { reason, sameNumberAs: userId } } });
      }
    }
    // They leave every group; the open group trips they host close, which ends those groups.
    const ids = [userId, ...otherIds];
    const groups = await leaveGroups(tx, ids, 'REMOVED');
    // Their live location ends, and so do shares on their matches and in the groups they host.
    return { ids, groups, ended: await endSharesOfUsers(tx, ids) };
  }
}
