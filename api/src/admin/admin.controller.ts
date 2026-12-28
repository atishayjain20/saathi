import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { AdminOnly } from '../auth/admin-only.decorator';
import { CurrentUserId } from '../auth/current-user.decorator';
import { AdminService } from './admin.service';
import {
  ApproveDto,
  AuditLogQueryDto,
  BanDto,
  BannedUsersQueryDto,
  RejectDto,
  ReportsQueryDto,
  ResolveReportDto,
  ResolveReviewDto,
  VerificationsQueryDto,
} from './dto';

@AdminOnly()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('verifications')
  listVerifications(@CurrentUserId() adminId: string, @Query() { status }: VerificationsQueryDto) {
    return this.admin.listVerifications(adminId, status);
  }

  @Post('verifications/:userId/id-image-url')
  @HttpCode(200)
  idImageUrl(@CurrentUserId() adminId: string, @Param('userId') userId: string) {
    return this.admin.idImageUrl(adminId, userId);
  }

  @Post('verifications/:userId/approve')
  @HttpCode(204)
  approve(@CurrentUserId() adminId: string, @Param('userId') userId: string, @Body() dto: ApproveDto) {
    return this.admin.approve(adminId, userId, dto.seenUpdatedAt);
  }

  @Post('verifications/:userId/reject')
  @HttpCode(204)
  reject(@CurrentUserId() adminId: string, @Param('userId') userId: string, @Body() dto: RejectDto) {
    return this.admin.reject(adminId, userId, dto.reason, dto.seenUpdatedAt);
  }

  @Get('reports')
  listReports(@Query() { status }: ReportsQueryDto) {
    return this.admin.listReports(status);
  }

  @Post('reports/:id/resolve')
  @HttpCode(204)
  resolveReport(@CurrentUserId() adminId: string, @Param('id') id: string, @Body() dto: ResolveReportDto) {
    return this.admin.resolveReport(adminId, id, dto);
  }

  @Get('reviews')
  listReviews() {
    return this.admin.listReviews();
  }

  @Post('reviews/:id/resolve')
  @HttpCode(204)
  resolveReview(@CurrentUserId() adminId: string, @Param('id') id: string, @Body() dto: ResolveReviewDto) {
    return this.admin.resolveReview(adminId, id, dto);
  }

  @Get('users')
  // The query is only validated (banned=true is the one supported filter), so it is not read.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  listBanned(@Query() _query: BannedUsersQueryDto) {
    return this.admin.listBanned();
  }

  @Post('users/:id/ban')
  @HttpCode(204)
  ban(@CurrentUserId() adminId: string, @Param('id') id: string, @Body() dto: BanDto) {
    return this.admin.ban(adminId, id, dto.reason);
  }

  @Post('users/:id/unban')
  @HttpCode(204)
  unban(@CurrentUserId() adminId: string, @Param('id') id: string) {
    return this.admin.unban(adminId, id);
  }

  @Get('audit-log')
  auditLog(@Query() { limit }: AuditLogQueryDto) {
    return this.admin.auditLog(limit);
  }
}
