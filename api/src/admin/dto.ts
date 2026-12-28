import { ReportStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsISO8601, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { trim } from '../common/validation';

export class VerificationsQueryDto {
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  status: 'PENDING' | 'APPROVED' | 'REJECTED' = 'PENDING';
}

// The updatedAt the admin saw in the queue. The decision is only written if the profile is still exactly that.
export class ApproveDto {
  @IsISO8601({ strict: true })
  seenUpdatedAt: string;
}

// The reason is shown to the user.
export class RejectDto extends ApproveDto {
  @Transform(trim)
  @Length(3, 300)
  reason: string;
}

export class BannedUsersQueryDto {
  @IsIn(['true'])
  banned: string;
}

// Kept in the audit log and shown in the banned list.
export class BanDto {
  @Transform(trim)
  @Length(3, 300)
  reason: string;
}

export class ReportsQueryDto {
  @IsEnum(ReportStatus)
  status: ReportStatus = ReportStatus.OPEN;
}

export class ResolveReportDto {
  @IsIn(['DISMISS', 'BAN'])
  action: 'DISMISS' | 'BAN';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ResolveReviewDto {
  @IsIn(['KEEP', 'HIDE', 'BAN'])
  action: 'KEEP' | 'HIDE' | 'BAN';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class AuditLogQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 100;
}
