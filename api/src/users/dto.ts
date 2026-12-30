import { Gender, HabitFrequency, IdType, SleepHabit, TravelStyle } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  registerDecorator,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IMAGE_CONTENT_TYPES, ImageContentType, MAX_IMAGE_BYTES } from '../storage/storage.service';
import { containsContactDetails } from '../common/contact';
import { Optional, trim } from '../common/validation';
import { isAtLeast18 } from './age';
import { INSTAGRAM_HANDLE, INTERESTS, MAX_INTERESTS, MAX_PROMPTS, PROMPT_ANSWER_MAX, PROMPTS } from './profile-options';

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

// A number or handle written here would defeat the rule that contact details reach a match only.
function NoContactDetails(message: string) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'noContactDetails',
      target: target.constructor,
      propertyName,
      options: { message },
      validator: { validate: (value: unknown) => typeof value === 'string' && !containsContactDetails(value) },
    });
}

// "@Asha.R " -> "asha.r". Anything else is left for the format check to refuse.
const normaliseHandle = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().replace(/^@/, '').toLowerCase() : value);

export class PromptAnswerDto {
  @IsIn(PROMPTS)
  promptId: (typeof PROMPTS)[number];

  @Transform(trim)
  @IsString()
  @Length(1, PROMPT_ANSWER_MAX)
  @NoContactDetails('Answers cannot include phone numbers, links or social media handles')
  answer: string;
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
  @NoContactDetails('Your bio cannot include phone numbers, links or social media handles')
  bio?: string;

  // The four single choices clear with null: a chosen option has no empty value of its own.
  @IsOptional()
  @IsEnum(TravelStyle)
  travelStyle?: TravelStyle | null;

  @IsOptional()
  @IsEnum(SleepHabit)
  sleepHabit?: SleepHabit | null;

  @IsOptional()
  @IsEnum(HabitFrequency)
  smoking?: HabitFrequency | null;

  @IsOptional()
  @IsEnum(HabitFrequency)
  drinking?: HabitFrequency | null;

  @Optional()
  @IsArray()
  @ArrayMaxSize(MAX_INTERESTS)
  @ArrayUnique()
  @IsIn(INTERESTS, { each: true })
  interests?: string[];

  // '' clears the handle.
  @Optional()
  @ValidateIf((_object, value) => value !== '')
  @Transform(normaliseHandle)
  @IsString()
  @Matches(INSTAGRAM_HANDLE, { message: 'Enter only your Instagram username, like @saathi.travels' })
  instagram?: string;

  @Optional()
  @IsArray()
  @ArrayMaxSize(MAX_PROMPTS)
  @ArrayUnique((prompt: PromptAnswerDto | null) => prompt?.promptId)
  @ValidateNested({ each: true })
  @Type(() => PromptAnswerDto)
  prompts?: PromptAnswerDto[];

  @Optional()
  @IsString()
  photoKey?: string;

  // Push for a new traveller on one of my routes; the in-app item is written either way.
  @Optional()
  @IsBoolean()
  notifyNewTravellers?: boolean;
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

  // Optional on purpose: with forbidNonWhitelisted a required field would show an old app the raw validator text,
  // not the "Update Saathi" message the service gives.
  @IsOptional()
  @IsString()
  selfieKey?: string;
}
