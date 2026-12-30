import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { AuthModule } from './auth/auth.module';
import { BlocksModule } from './blocks/blocks.module';
import { CitiesController } from './cities/cities.controller';
import { validateEnv } from './config/env.validation';
import { GroupsModule } from './groups/groups.module';
import { HealthController } from './health/health.controller';
import { LocationModule } from './location/location.module';
import { PlanModule } from './plan/plan.module';
import { PrismaModule } from './prisma/prisma.module';
import { PushModule } from './push/push.module';
import { RealtimeModule } from './realtime/realtime.module';
import { ReportsModule } from './reports/reports.module';
import { RequestsModule } from './requests/requests.module';
import { ReviewsModule } from './reviews/reviews.module';
import { TripsModule } from './trips/trips.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // Per-IP default; the OTP routes set stricter limits. Off in tests, which log in hundreds of times from one IP.
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 120 }],
      skipIf: () => process.env.NODE_ENV === 'test',
      errorMessage: 'Too many requests. Please wait a few minutes and try again.',
    }),
    PrismaModule,
    RealtimeModule,
    PushModule,
    AuthModule,
    UsersModule,
    AdminModule,
    ReportsModule,
    TripsModule,
    GroupsModule,
    RequestsModule,
    ReviewsModule,
    BlocksModule,
    LocationModule,
    PlanModule,
  ],
  controllers: [HealthController, CitiesController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
