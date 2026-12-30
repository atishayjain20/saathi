import { DateFlex, LookingFor, SwipeAction, TripMode } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import { IsDateOnly, Optional, trim } from '../common/validation';

export class CreateTripDto {
  @IsInt()
  @Min(1)
  sourceCityId: number;

  @IsInt()
  @Min(1)
  destCityId: number;

  @IsDateOnly()
  dateFrom: string;

  @IsDateOnly()
  dateTo: string;

  // Absent means FIXED. For WEEKENDS and ANYTIME the dates are the window the trip fits in.
  @Optional()
  @IsIn(Object.values(DateFlex))
  dateFlex?: DateFlex;

  @IsEnum(TripMode)
  mode: TripMode;

  @IsEnum(LookingFor)
  lookingFor: LookingFor;

  @Optional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class DeckQueryDto {
  // The id of the last card the client holds.
  @Optional()
  @IsUUID()
  after?: string;
}

export class SwipeDto {
  @IsUUID()
  targetTripId: string;

  @IsEnum(SwipeAction)
  action: SwipeAction;
}

export class JoinRequestDto {
  @IsUUID()
  targetTripId: string;
}
