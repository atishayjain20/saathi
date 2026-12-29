import { Body, Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { AllowBanned } from '../auth/allow-banned.decorator';
import { CurrentUserId } from '../auth/current-user.decorator';
import { IdVerificationDto, UpdateMeDto, UploadUrlDto } from './dto';
import { UsersService } from './users.service';

@Controller('me')
export class MeController {
  constructor(private readonly users: UsersService) {}

  @Get()
  get(@CurrentUserId() userId: string) {
    return this.users.getMe(userId);
  }

  @Patch()
  update(@CurrentUserId() userId: string, @Body() dto: UpdateMeDto) {
    return this.users.updateMe(userId, dto);
  }

  // A banned user may still delete their account (DPDP); the ban stays in force for the number.
  @AllowBanned()
  @Delete()
  @HttpCode(204)
  delete(@CurrentUserId() userId: string) {
    return this.users.deleteAccount(userId);
  }

  @Post('photo-upload-url')
  @HttpCode(200)
  photoUploadUrl(@CurrentUserId() userId: string, @Body() dto: UploadUrlDto) {
    return this.users.createUploadUrl('photos', userId, dto);
  }

  @Post('id-verification/upload-url')
  @HttpCode(200)
  idUploadUrl(@CurrentUserId() userId: string, @Body() dto: UploadUrlDto) {
    return this.users.createUploadUrl('ids', userId, dto);
  }

  @Post('id-verification/selfie-upload-url')
  @HttpCode(200)
  selfieUploadUrl(@CurrentUserId() userId: string, @Body() dto: UploadUrlDto) {
    return this.users.createUploadUrl('selfies', userId, dto);
  }

  @Post('id-verification/selfie-pose')
  @HttpCode(200)
  selfiePose(@CurrentUserId() userId: string) {
    return this.users.issueSelfiePose(userId);
  }

  @Post('id-verification')
  @HttpCode(200)
  submitId(@CurrentUserId() userId: string, @Body() dto: IdVerificationDto) {
    return this.users.submitIdVerification(userId, dto);
  }
}
