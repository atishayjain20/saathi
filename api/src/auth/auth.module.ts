import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ConsoleSmsSender } from './console-sms-sender';
import { Msg91SmsSender } from './msg91-sms-sender';
import { Msg91WidgetSmsSender } from './msg91-widget-sms-sender';
import { JwtAuthGuard } from './jwt-auth.guard';
import { OtpService } from './otp.service';
import { SmsSender } from './sms-sender';
import { TokenService } from './token.service';

@Module({
  imports: [
    UsersModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({ secret: config.getOrThrow<string>('JWT_SECRET') }),
    }),
  ],
  exports: [JwtModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    OtpService,
    TokenService,
    {
      provide: SmsSender,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const provider = config.getOrThrow<string>('SMS_PROVIDER');
        if (provider === 'console') return new ConsoleSmsSender();
        if (provider === 'msg91') {
          return new Msg91SmsSender({
            authKey: config.getOrThrow<string>('MSG91_AUTH_KEY'),
            templateId: config.getOrThrow<string>('MSG91_OTP_TEMPLATE_ID'),
            otpVar: config.get<string>('MSG91_OTP_VAR') || 'OTP',
          });
        }
        if (provider === 'msg91widget') {
          return new Msg91WidgetSmsSender({
            authKey: config.getOrThrow<string>('MSG91_AUTH_KEY'),
            widgetId: config.getOrThrow<string>('MSG91_WIDGET_ID'),
          });
        }
        throw new Error(`Unknown SMS_PROVIDER: ${provider}`);
      },
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AuthModule {}
