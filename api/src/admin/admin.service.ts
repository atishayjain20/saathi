import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, ReportStatus, VerificationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';
import { ResolveReportDto } from './dto';

const LIST_LIMIT = 50;
const BANNED_LIST_LIMIT = 100;

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  // The admin's own ID is left out: nobody approves themselves.
  async listVerifications(adminId: string, status: 'PENDING' | 'APPROVED' | 'REJECTED') {
    const users = await this.prisma.user.findMany({
      where: { verificationStatus: status, id: { not: adminId } },
      orderBy: { idSubmittedAt: 'asc' },
      take: LIST_LIMIT,
      include: { homeCity: true },
    });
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
      })),
    );
  }

  async idImageUrl(adminId: string, userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.idImageKey) throw new NotFoundException('No ID image for this user');

    // Throws 409 if the file is no longer the one the user submitted; then nothing is logged or returned.
    const url = await this.storage.createAdminViewUrl(user.idImageKey, user.idImageEtag);
    await this.prisma.auditLog.create({
      data: { adminId, action: 'ID_IMAGE_VIEWED', targetUserId: userId, details: { idImageKey: user.idImageKey } },
    });
    return { url };
  }

  async approve(adminId: string, userId: string, seenUpdatedAt: string) {
    const user = await this.requirePendingForReview(adminId, userId);
    if (!user.idImageKey) throw new ConflictException('No ID image to check');
    await this.storage.assertIdImageUnchanged(user.idImageKey, user.idImageEtag);

    // The admin must have opened the ID (as it is now) before approving it.
    const viewed = await this.prisma.auditLog.findFirst({
      where: {
        adminId,
        targetUserId: userId,
        action: 'ID_IMAGE_VIEWED',
        createdAt: user.idSubmittedAt ? { gte: user.idSubmittedAt } : undefined,
      },
      select: { id: true },
    });
    if (!viewed) throw new ConflictException('View the ID before approving');

    await this.decide(adminId, userId, seenUpdatedAt, { verificationStatus: VerificationStatus.APPROVED, rejectionReason: null }, { action: 'ID_APPROVED' });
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
  }

  ban(adminId: string, userId: string, reason: string) {
    return this.prisma.$transaction((tx) => this.banUser(tx, adminId, userId, reason));
  }

  async unban(adminId: string, userId: string) {
    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new NotFoundException('User not found');
      if (!user.bannedAt) throw new ConflictException('User is not banned');
      await tx.user.update({ where: { id: userId }, data: { bannedAt: null, banReason: null } });
      await tx.bannedPhone.deleteMany({ where: { phone: user.phone } });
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
      },
    });
    return Promise.all(
      reports.map(async (report) => ({
        id: report.id,
        reason: report.reason,
        details: report.details,
        createdAt: report.createdAt.toISOString(),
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
    await this.prisma.$transaction(async (tx) => {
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
        await this.banUser(tx, adminId, report.reportedUserId, dto.note ?? `Banned after report ${report.id}`);
      }
      await tx.auditLog.create({
        data: {
          adminId,
          action: 'REPORT_RESOLVED',
          targetUserId: report.reportedUserId,
          details: { reportId, action: dto.action, note: dto.note ?? null },
        },
      });
    });
  }

  async auditLog(limit: number) {
    const entries = await this.prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: limit });
    // The log keeps no foreign key to users, so names are looked up; a deleted user shows a null name.
    const userIds = new Set<string>();
    for (const entry of entries) {
      userIds.add(entry.adminId);
      if (entry.targetUserId) userIds.add(entry.targetUserId);
    }
    const users = await this.prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } });
    const nameById = new Map(users.map((user) => [user.id, user.name]));
    return entries.map((entry) => ({
      id: entry.id,
      adminId: entry.adminId,
      admin: { id: entry.adminId, name: nameById.get(entry.adminId) ?? null },
      action: entry.action,
      targetUserId: entry.targetUserId,
      target: entry.targetUserId ? { id: entry.targetUserId, name: nameById.get(entry.targetUserId) ?? null } : null,
      details: entry.details,
      createdAt: entry.createdAt.toISOString(),
    }));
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

  // Banning also blocks the phone from signing up again and ends every session.
  private async banUser(tx: Prisma.TransactionClient, adminId: string, userId: string, reason: string) {
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === 'ADMIN') throw new ConflictException('An admin cannot be banned');

    await tx.user.update({ where: { id: userId }, data: { bannedAt: user.bannedAt ?? new Date(), banReason: reason } });
    await tx.bannedPhone.upsert({
      where: { phone: user.phone },
      create: { phone: user.phone, reason },
      update: { reason },
    });
    await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.auditLog.create({ data: { adminId, action: 'USER_BANNED', targetUserId: userId, details: { reason } } });
  }
}
