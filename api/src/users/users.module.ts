import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { MeController } from './me.controller';
import { UsersService } from './users.service';

@Module({
  imports: [StorageModule],
  controllers: [MeController],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
