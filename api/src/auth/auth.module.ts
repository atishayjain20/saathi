import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { UsersModule } from '../users/users.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { ConsoleSmsSender } from './console-sms-sender';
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
      // shortcut: console is the only provider; add the MSG91 case here before launch.
      useFactory: (config: ConfigService) => {
        const provider = config.getOrThrow<string>('SMS_PROVIDER');
        if (provider === 'console') return new ConsoleSmsSender();
        throw new Error(`Unknown SMS_PROVIDER: ${provider}`);
      },
    },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AuthModule {}
