import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateReportDto } from './dto';

const MAX_REPORTS_PER_DAY = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // albumPhotoId is set only by the album, so the public POST /reports cannot attach a photo.
  async create(reporterId: string, dto: CreateReportDto, albumPhotoId?: string) {
    if (dto.reportedUserId === reporterId) throw new BadRequestException('You cannot report yourself');

    // The lock makes "count, then create" atomic per reporter, so parallel requests cannot pass the limit.
    // The count includes every report from the last 24 hours, resolved or not.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${reporterId}))`;
      const reportsToday = await tx.report.count({
        where: { reporterId, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
      });
      if (reportsToday >= MAX_REPORTS_PER_DAY) {
        throw new HttpException('You have sent too many reports today', HttpStatus.TOO_MANY_REQUESTS);
      }

      const reported = await tx.user.findUnique({ where: { id: dto.reportedUserId }, select: { id: true } });
      if (!reported) throw new NotFoundException('User not found');

      const report = await tx.report.create({
        data: {
          reporterId,
          reportedUserId: dto.reportedUserId,
          reason: dto.reason,
          details: dto.details?.trim() || null,
          albumPhotoId,
        },
      });
      return { id: report.id };
    });
  }
}
