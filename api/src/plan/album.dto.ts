import { ReportReason } from '@prisma/client';
import { IsEnum, IsString, MaxLength } from 'class-validator';
import { Optional } from '../common/validation';

export class ConfirmPhotoDto {
  // The service checks that it is this person's own album upload.
  @IsString()
  @MaxLength(200)
  key: string;
}

// The same fields as CreateReportDto without the person: the report is about whoever uploaded the photo.
export class ReportPhotoDto {
  @IsEnum(ReportReason)
  reason: ReportReason;

  @Optional()
  @IsString()
  @MaxLength(1000)
  details?: string;
}
