import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsString, Length, Max, MaxLength, Min, MinLength } from 'class-validator';
import { Optional, trim } from '../common/validation';

export class CreateRequestDto {
  @Optional()
  @Transform(trim)
  @IsString()
  @MaxLength(300)
  message?: string;
}

export class ListRequestsQueryDto {
  @IsIn(['incoming', 'outgoing'])
  box: 'incoming' | 'outgoing';
}

// Query-string values arrive as text, hence the Type conversion.
export class MessagesQueryDto {
  @Optional()
  @IsString()
  @MinLength(1)
  before?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 50;
}

export class SendMessageDto {
  @Transform(trim)
  @IsString()
  @Length(1, 2000)
  body: string;
}

export class SharePhoneDto {
  @IsBoolean()
  share: boolean;
}
