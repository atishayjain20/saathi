import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { Optional, trim } from '../common/validation';

export const DESCRIPTION_MAX = 80;
export const AMOUNT_MAX_PAISE = 10_000_000;
export const SHARERS_MAX = 6;

export class CreateExpenseDto {
  @Transform(trim)
  @IsString()
  @Length(1, DESCRIPTION_MAX)
  description: string;

  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX_PAISE)
  amountPaise: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SHARERS_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  sharerIds: string[];
}

// Only the fields sent change.
export class UpdateExpenseDto {
  @Optional()
  @Transform(trim)
  @IsString()
  @Length(1, DESCRIPTION_MAX)
  description?: string;

  @Optional()
  @IsInt()
  @Min(1)
  @Max(AMOUNT_MAX_PAISE)
  amountPaise?: number;

  @Optional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SHARERS_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  sharerIds?: string[];
}

export class CreateSettlementDto {
  @IsUUID('all')
  fromUserId: string;

  @IsUUID('all')
  toUserId: string;

  @IsInt()
  @Min(1)
  amountPaise: number;
}
