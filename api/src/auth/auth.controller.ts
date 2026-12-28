import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { LogoutDto, RefreshTokenDto, RequestOtpDto, VerifyOtpDto } from './dto';
import { OtpService } from './otp.service';
import { Public } from './public.decorator';
import { TokenService } from './token.service';

const TEN_MINUTES = 10 * 60 * 1000;

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
  ) {}

  // Per-IP limits sit on top of the per-phone limit; generous because many phones share one mobile-carrier IP.
  @Throttle({ default: { limit: 20, ttl: TEN_MINUTES } })
  @Post('otp/request')
  @HttpCode(204)
  async requestOtp(@Body() dto: RequestOtpDto) {
    await this.otp.request(dto.phone);
  }

  @Throttle({ default: { limit: 40, ttl: TEN_MINUTES } })
  @Post('otp/verify')
  @HttpCode(200)
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.auth.verifyOtp(dto.phone, dto.code, dto.acceptTerms);
  }

  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshTokenDto) {
    return this.tokens.refresh(dto.refreshToken);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: LogoutDto) {
    await this.tokens.logout(dto.refreshToken, dto.pushEndpoint);
  }
}
