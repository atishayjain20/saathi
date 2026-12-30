import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { UploadUrlDto } from '../users/dto';
import { ConfirmPhotoDto, ReportPhotoDto } from './album.dto';
import { AlbumService } from './album.service';

@Controller('requests/:requestId/album')
export class RequestAlbumController {
  constructor(private readonly album: AlbumService) {}

  @Get()
  list(@CurrentUserId() userId: string, @Param('requestId') requestId: string) {
    return this.album.list(userId, { requestId });
  }

  @Post('upload-url')
  @HttpCode(200)
  uploadUrl(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Body() dto: UploadUrlDto) {
    return this.album.uploadUrl(userId, { requestId }, dto);
  }

  @Post('photos')
  confirm(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Body() dto: ConfirmPhotoDto) {
    return this.album.confirm(userId, { requestId }, dto.key);
  }

  @Delete('photos/:photoId')
  @HttpCode(204)
  remove(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('photoId') photoId: string) {
    return this.album.remove(userId, { requestId }, photoId);
  }

  @Post('photos/:photoId/report')
  report(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('photoId') photoId: string, @Body() dto: ReportPhotoDto) {
    return this.album.report(userId, { requestId }, photoId, dto);
  }
}

@Controller('groups/:tripId/album')
export class GroupAlbumController {
  constructor(private readonly album: AlbumService) {}

  @Get()
  list(@CurrentUserId() userId: string, @Param('tripId') tripId: string) {
    return this.album.list(userId, { tripId });
  }

  @Post('upload-url')
  @HttpCode(200)
  uploadUrl(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Body() dto: UploadUrlDto) {
    return this.album.uploadUrl(userId, { tripId }, dto);
  }

  @Post('photos')
  confirm(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Body() dto: ConfirmPhotoDto) {
    return this.album.confirm(userId, { tripId }, dto.key);
  }

  @Delete('photos/:photoId')
  @HttpCode(204)
  remove(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('photoId') photoId: string) {
    return this.album.remove(userId, { tripId }, photoId);
  }

  @Post('photos/:photoId/report')
  report(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('photoId') photoId: string, @Body() dto: ReportPhotoDto) {
    return this.album.report(userId, { tripId }, photoId, dto);
  }
}
