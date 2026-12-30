import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { Optional, trim } from '../common/validation';

export const PLAN_KINDS = ['CHECKLIST', 'ITINERARY'] as const;
export const TEXT_MAX = 200;
export const DAY_MAX = 30;

const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIME_MESSAGE = 'time must be like 09:30 (24-hour)';

// Which fields suit which kind is a service rule (the 400 says it); here only the shape of each field is checked.
export class CreatePlanItemDto {
  @IsIn(PLAN_KINDS)
  kind: (typeof PLAN_KINDS)[number];

  @Transform(trim)
  @IsString()
  @Length(1, TEXT_MAX)
  text: string;

  @Optional()
  @IsUUID()
  assigneeId?: string;

  @Optional()
  @IsInt()
  @Min(1)
  @Max(DAY_MAX)
  day?: number;

  @Optional()
  @Matches(TIME_24H, { message: TIME_MESSAGE })
  time?: string;

  // An empty note is stored as null.
  @Optional()
  @Transform(trim)
  @IsString()
  @Length(0, TEXT_MAX)
  note?: string;
}

// Only the fields sent change. An explicit null clears assigneeId, time and note; text, done and day refuse null.
export class UpdatePlanItemDto {
  @Optional()
  @Transform(trim)
  @IsString()
  @Length(1, TEXT_MAX)
  text?: string;

  @Optional()
  @IsBoolean()
  done?: boolean;

  @IsOptional()
  @IsUUID()
  assigneeId?: string | null;

  @Optional()
  @IsInt()
  @Min(1)
  @Max(DAY_MAX)
  day?: number;

  @IsOptional()
  @Matches(TIME_24H, { message: TIME_MESSAGE })
  time?: string | null;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(0, TEXT_MAX)
  note?: string | null;
}
