import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';

@Module({ imports: [StorageModule], controllers: [TripsController], providers: [TripsService] })
export class TripsModule {}
