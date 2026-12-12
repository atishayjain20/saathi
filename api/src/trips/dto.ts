import { LookingFor, TripMode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsEnum, IsInt, IsString, Max, MaxLength, Min } from 'class-validator';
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

// Query-string values arrive as text, hence the Type conversions.
export class SearchTripsDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sourceCityId: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  destCityId: number;

  @IsDateOnly()
  dateFrom: string;

  @IsDateOnly()
  dateTo: string;

  // The searcher's own preference.
  @IsEnum(LookingFor)
  lookingFor: LookingFor = LookingFor.ANY;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  page: number = 1;
}
