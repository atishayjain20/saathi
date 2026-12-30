import { DateFlex, LookingFor, SwipeAction, TripMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsString, IsUUID, Matches, MaxLength, Min } from 'class-validator';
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

  // Absent means true: also show trips to places within 50 km. Matching needs it on in both trips.
  @Optional()
  @IsBoolean()
  includeNearby?: boolean;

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

  // Only trips on my train, on my date (needs a ticket on my trip).
  @Optional()
  @IsIn(['true'])
  sameTrain?: 'true';
}

// The body of PUT /trips/:id/train. Own message, so a wrong value is never repeated back.
export class TrainTicketDto {
  @Transform(trim)
  @IsString()
  @Matches(/^\d{10}$/, { message: 'PNR must be 10 digits' })
  pnr: string;
}

// The filter of the logged-out browse list: a destination, and optionally a date range (both dates or neither; the service checks that).
export class BrowseQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  destCityId: number;

  @Optional()
  @IsDateOnly()
  dateFrom?: string;

  @Optional()
  @IsDateOnly()
  dateTo?: string;
}

export class BrowseMemberQueryDto extends BrowseQueryDto {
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
