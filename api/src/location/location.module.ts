import { Module } from '@nestjs/common';
import { LocationConfigController, LocationController, LocationEnabledGuard } from './location.controller';
import { LocationService } from './location.service';

// Realtime and push are global modules.
@Module({ controllers: [LocationConfigController, LocationController], providers: [LocationService, LocationEnabledGuard] })
export class LocationModule {}
