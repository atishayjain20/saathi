import { ReportReason } from '@prisma/client';
import { IsEnum, IsString, IsUUID, MaxLength } from 'class-validator';
import { Optional } from '../common/validation';

export class CreateReportDto {
  @IsUUID()
  reportedUserId: string;

  @IsEnum(ReportReason)
  reason: ReportReason;

  @Optional()
  @IsString()
  @MaxLength(1000)
  details?: string;
}
