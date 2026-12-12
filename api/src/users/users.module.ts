import { Module } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';
import { MeController } from './me.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [MeController],
  providers: [UsersService, StorageService],
  exports: [UsersService],
})
export class UsersModule {}
