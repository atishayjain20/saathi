import { Gender, IdType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  registerDecorator,
  ValidateIf,
} from 'class-validator';
import { IMAGE_CONTENT_TYPES, ImageContentType, MAX_IMAGE_BYTES } from '../storage/storage.service';
import { isAtLeast18 } from './age';

// Absent fields are skipped; an explicit null is still a validation error (it would erase profile data).
const Optional = () => ValidateIf((_object, value) => value !== undefined);

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

function IsAdult() {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isAdult',
      target: target.constructor,
      propertyName,
      options: { message: 'You must be at least 18 years old' },
      validator: { validate: (value: unknown) => typeof value === 'string' && isAtLeast18(value) },
    });
}

export class UpdateMeDto {
  @Optional()
  @Transform(trim)
  @Length(2, 60)
  name?: string;

  @Optional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'dob must be a date like 1995-04-30' })
  @IsISO8601({ strict: true })
  @IsAdult()
  dob?: string;

  @Optional()
  @IsEnum(Gender)
  gender?: Gender;

  @Optional()
  @IsInt()
  @Min(1)
  homeCityId?: number;

  @Optional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @Length(1, 30, { each: true })
  languages?: string[];

  @Optional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  @Optional()
  @IsString()
  photoKey?: string;
}

export class UploadUrlDto {
  @IsIn(IMAGE_CONTENT_TYPES)
  contentType: ImageContentType;

  // Signed into the upload link, so storage refuses a file of any other size.
  @IsInt()
  @Min(1)
  @Max(MAX_IMAGE_BYTES)
  contentLength: number;
}

export class IdVerificationDto {
  @IsEnum(IdType)
  idType: IdType;

  // Exactly four characters, so a full ID number can never be submitted by mistake.
  @Matches(/^[A-Za-z0-9]{4}$/, { message: 'idLast4 must be exactly the last 4 letters or digits of the ID number' })
  idLast4: string;

  @IsString()
  idImageKey: string;
}
