import { LocationAudience } from '@prisma/client';
import { IsEnum, IsIn, IsISO8601, IsNumber, IsUUID, Max, Min } from 'class-validator';
import { Optional } from '../common/validation';

export const DURATION_HOURS = [1, 4, 8];

export class StartShareDto {
  @IsEnum(LocationAudience)
  audience: LocationAudience;

  // Exactly the one that fits the audience (MATCH: requestId, GROUP: tripId, LINK: none); the service checks the pairing.
  @Optional()
  @IsUUID()
  requestId?: string;

  @Optional()
  @IsUUID()
  tripId?: string;

  @IsIn(DURATION_HOURS)
  durationHours: number;
}

// Exactly one of the two; the service checks that.
export class ViewSharesQueryDto {
  @Optional()
  @IsUUID()
  requestId?: string;

  @Optional()
  @IsUUID()
  tripId?: string;
}

const finite = { allowNaN: false, allowInfinity: false };

export class PointDto {
  @IsNumber(finite)
  @Min(-90)
  @Max(90)
  lat: number;

  @IsNumber(finite)
  @Min(-180)
  @Max(180)
  lng: number;

  @IsNumber(finite)
  @Min(0)
  @Max(10_000)
  accuracyM: number;

  // When the phone took the fix, as an ISO 8601 time.
  @IsISO8601({ strict: true })
  at: string;
}
