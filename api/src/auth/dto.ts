import { IsBoolean, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Optional } from '../common/validation';

const PHONE = /^\+91[6-9]\d{9}$/;

export class RequestOtpDto {
  @Matches(PHONE, { message: 'phone must be +91 followed by 10 digits starting with 6-9' })
  phone: string;
}

export class VerifyOtpDto extends RequestOtpDto {
  @Matches(/^\d{6}$/, { message: 'code must be 6 digits' })
  code: string;

  // Required (true) for a new user; ignored for an existing one.
  @Optional()
  @IsBoolean()
  acceptTerms?: boolean;
}

export class RefreshTokenDto {
  @IsString()
  @MinLength(1)
  refreshToken: string;
}

export class LogoutDto extends RefreshTokenDto {
  // The push endpoint of the device that is logging out, so it stops getting this user's notifications.
  @Optional()
  @IsString()
  @MaxLength(1000)
  pushEndpoint?: string;
}
