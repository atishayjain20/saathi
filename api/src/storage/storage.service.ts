import { BadRequestException, ConflictException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UPLOAD_URL_SECONDS = 5 * 60;
const VIEW_URL_SECONDS = 10 * 60;
const ADMIN_VIEW_URL_SECONDS = 60;
const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

export type UploadFolder = 'photos' | 'ids' | 'selfies' | 'albums';
export type ImageContentType = keyof typeof EXTENSIONS;
export const IMAGE_CONTENT_TYPES = Object.keys(EXTENSIONS) as ImageContentType[];

const isNotFound = (error: unknown) =>
  (error as { name?: string })?.name === 'NotFound' ||
  (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode === 404;

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3: S3Client;
  private readonly bucket: string;

  constructor(config: ConfigService) {
    this.bucket = config.getOrThrow('S3_BUCKET');
    this.s3 = new S3Client({
      endpoint: config.getOrThrow('S3_ENDPOINT'),
      region: config.getOrThrow('S3_REGION'),
      credentials: {
        accessKeyId: config.getOrThrow('S3_ACCESS_KEY_ID'),
        secretAccessKey: config.getOrThrow('S3_SECRET_ACCESS_KEY'),
      },
      forcePathStyle: true,
      // The newer SDK adds checksum headers to presigned URLs, which browsers and R2 do not expect.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  // Content type and exact size are part of the signature, so storage rejects any other upload.
  async createUploadUrl(folder: UploadFolder, userId: string, contentType: ImageContentType, contentLength: number) {
    const key = `${folder}/${userId}/${randomUUID()}.${EXTENSIONS[contentType]}`;
    const uploadUrl = await getSignedUrl(
      this.s3,
      new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType, ContentLength: contentLength }),
      {
        expiresIn: UPLOAD_URL_SECONDS,
        signableHeaders: new Set(['content-type', 'content-length']),
        unhoistableHeaders: new Set(['content-type', 'content-length']),
      },
    );
    return { uploadUrl, key };
  }

  // Returns null when the file is gone or is not the file that was attached (its ETag changed),
  // and when storage is down: no link is the safe answer for a profile photo.
  async createViewUrl(key: string | null, attachedEtag: string | null) {
    if (!key) return null;
    try {
      const head = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!attachedEtag || head.ETag !== attachedEtag) return null;
      return await getSignedUrl(
        this.s3,
        new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentType: head.ContentType }),
        { expiresIn: VIEW_URL_SECONDS },
      );
    } catch (error) {
      if (!isNotFound(error)) this.logger.error(`Could not check ${key}: ${error}`);
      return null;
    }
  }

  // For admins viewing an ID image: 60 seconds, never cached, and only if the file is still the one the user submitted.
  async createAdminViewUrl(key: string, attachedEtag: string | null) {
    const head = await this.headUnchanged(key, attachedEtag);
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({ Bucket: this.bucket, Key: key, ResponseContentType: head.ContentType, ResponseCacheControl: 'no-store' }),
      { expiresIn: ADMIN_VIEW_URL_SECONDS },
    );
  }

  // Approving an ID is only valid if the stored ID image and selfie are still the files the user submitted.
  async assertImageUnchanged(key: string, attachedEtag: string | null) {
    await this.headUnchanged(key, attachedEtag);
  }

  // Deletes every photo, ID image, selfie and album photo this user ever uploaded (keys live under photos/<id>/, ids/<id>/, selfies/<id>/ and albums/<id>/), not only the attached ones.
  // Failures are logged, not thrown: the account is already deleted.
  // shortcut: one list call (up to 1000 files per folder) and no retry; a cleanup job should retry what failed.
  async deleteUserFiles(userId: string) {
    for (const folder of ['photos', 'ids', 'selfies', 'albums']) {
      try {
        const listed = await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: `${folder}/${userId}/` }));
        const objects = (listed.Contents ?? []).map((object) => ({ Key: object.Key }));
        if (objects.length > 0) await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: objects } }));
      } catch (error) {
        this.logger.error(`Could not delete ${folder}/${userId}/ files: ${error}`);
      }
    }
  }

  // Removes one file after its row is gone. A failure is logged, not thrown: the photo is already deleted for the user.
  // shortcut: no retry; a file that stays is unreachable and goes with the account sweep.
  async deleteFile(key: string) {
    try {
      await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: [{ Key: key }] } }));
    } catch (error) {
      this.logger.error(`Could not delete ${key}: ${error}`);
    }
  }

  private async headUnchanged(key: string, attachedEtag: string | null) {
    const changed = () => new ConflictException('Image changed, ask user to re-upload');
    let head;
    try {
      head = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      if (isNotFound(error)) throw changed();
      this.logger.error(`Could not check ${key}: ${error}`);
      throw new ServiceUnavailableException('Storage is unavailable, try again');
    }
    if (!attachedEtag || head.ETag !== attachedEtag) throw changed();
    return head;
  }

  // Run when a key is attached to a profile. Returns the ETag to store, so a later swap of the file is detectable.
  // shortcut: a rejected file stays in the bucket; a cleanup job can remove unattached objects later.
  async assertImageUploaded(key: string) {
    let head;
    try {
      head = await this.s3.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (error) {
      if (isNotFound(error)) throw new BadRequestException('Upload the image first');
      this.logger.error(`Could not check ${key}: ${error}`);
      throw new ServiceUnavailableException('Storage is unavailable, try again');
    }
    if ((head.ContentLength ?? 0) > MAX_IMAGE_BYTES) throw new BadRequestException('Image is larger than 5 MB');
    if (!head.ContentType || !(head.ContentType in EXTENSIONS)) throw new BadRequestException('File is not a JPEG, PNG or WebP image');
    return head.ETag as string;
  }
}
