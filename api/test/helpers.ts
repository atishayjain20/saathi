import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { SmsSender } from '../src/auth/sms-sender';
import { PrismaService } from '../src/prisma/prisma.service';
import { PushPayload, PushService } from '../src/push/push.service';
import { setupApp } from '../src/setup-app';
import { TripsService } from '../src/trips/trips.service';

// Keeps the last OTP per phone so tests can log in without reading logs.
export class CapturingSmsSender extends SmsSender {
  readonly codes = new Map<string, string>();

  async sendOtp(phone: string, code: string) {
    this.codes.set(phone, code);
  }
}

// Records what would be pushed instead of calling a push service. Registering and removing devices stay real.
export class CapturingPushService extends PushService {
  readonly sent: { userIds: string[]; push: PushPayload }[] = [];

  notify(userIds: string[], push: PushPayload) {
    this.sent.push({ userIds, push });
  }

  // Code that awaits its pushes (the new-traveller fan-out) calls deliver directly.
  async deliver(userIds: string[], push: PushPayload) {
    this.sent.push({ userIds, push });
  }
}

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  sms: CapturingSmsSender;
  pushes: CapturingPushService['sent'];
  // Waits for the new-traveller fan-outs that posting trips started (they run after the response). Call it before counting notifications or pushes.
  settle: () => Promise<void>;
  http: () => ReturnType<typeof request>;
}

export async function createTestApp(): Promise<TestContext> {
  const sms = new CapturingSmsSender();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SmsSender)
    .useValue(sms)
    .overrideProvider(PushService)
    .useClass(CapturingPushService)
    .compile();
  const app = moduleRef.createNestApplication();
  setupApp(app);
  await app.init();
  const pushes = (app.get(PushService) as CapturingPushService).sent;
  const announced = jest.spyOn(app.get(TripsService) as unknown as { announceNewTrip: () => Promise<void> }, 'announceNewTrip');
  const settle = async () => {
    await Promise.allSettled(announced.mock.results.map((result) => result.value));
    announced.mockClear();
  };
  return { app, prisma: app.get(PrismaService), sms, pushes, settle, http: () => request(app.getHttpServer()) };
}

export async function resetDb(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "AuditLog", "Report", "Trip", "RefreshToken", "OtpCode", "BannedPhone", "User", "City" RESTART IDENTITY CASCADE',
  );
}

let phoneCounter = 0;
// Unique valid Indian mobile number per call.
export const newPhone = () => `+91${9000000000 + ++phoneCounter}`;

export async function login(ctx: TestContext, phone = newPhone()) {
  await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
  const res = await ctx.http().post('/auth/otp/verify').send({ phone, code: ctx.sms.codes.get(phone), acceptTerms: true }).expect(200);
  return { phone, ...res.body } as {
    phone: string;
    accessToken: string;
    refreshToken: string;
    isNewUser: boolean;
    user: Record<string, unknown> & { id: string };
  };
}

export const bearer = (accessToken: string) => ({ Authorization: `Bearer ${accessToken}` });

export const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);

// Uploads straight to the presigned URL, the way the browser will.
export function putToStorage(uploadUrl: string, contentType: string, body: Buffer) {
  return fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body });
}

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  forcePathStyle: true,
});

// Writes an object with full storage access, the way a leaked or abused link could not.
export const putObjectDirect = (key: string, body: Buffer, contentType: string) =>
  s3.send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: body, ContentType: contentType }));

export const objectExists = (key: string) =>
  s3.send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key })).then(
    () => true,
    (error) => (error.$metadata?.httpStatusCode === 404 ? false : Promise.reject(error)),
  );

// Asks for an upload URL, uploads the bytes, returns the key.
export async function uploadImage(
  ctx: TestContext,
  accessToken: string,
  path: '/me/photo-upload-url' | '/me/id-verification/upload-url' | '/me/id-verification/selfie-upload-url',
  body = JPEG_BYTES,
) {
  const res = await ctx
    .http()
    .post(path)
    .set(bearer(accessToken))
    .send({ contentType: 'image/jpeg', contentLength: body.length })
    .expect(200);
  const put = await putToStorage(res.body.uploadUrl, 'image/jpeg', body);
  expect(put.status).toBe(200);
  return res.body.key as string;
}

export const ADMIN_PHONE = '+919999999999'; // listed in ADMIN_PHONES by setup-env.ts

export const ADMIN2_PHONE = '+919999999998'; // second admin, for two-admin races

export const loginAsAdmin = (ctx: TestContext, phone = ADMIN_PHONE) => login(ctx, phone);

// Fills in a complete profile (photo included) for a logged-in user.
export async function completeProfile(
  ctx: TestContext,
  session: { accessToken: string },
  options: { gender?: 'MALE' | 'FEMALE' | 'OTHER'; name?: string } = {},
) {
  const city = await ctx.prisma.city.upsert({
    where: { name_state: { name: 'Jaipur', state: 'Rajasthan' } },
    create: { name: 'Jaipur', state: 'Rajasthan' },
    update: {},
  });
  const photoKey = await uploadImage(ctx, session.accessToken, '/me/photo-upload-url');
  await ctx
    .http()
    .patch('/me')
    .set(bearer(session.accessToken))
    .send({
      name: options.name ?? 'Asha Rao',
      dob: '1995-04-10',
      gender: options.gender ?? 'FEMALE',
      homeCityId: city.id,
      languages: ['English'],
      photoKey,
    })
    .expect(200);
  return { city, photoKey };
}

// A new user whose profile is complete (needed for ID verification and trips).
export async function loginWithCompleteProfile(
  ctx: TestContext,
  options: { gender?: 'MALE' | 'FEMALE' | 'OTHER'; name?: string } = {},
) {
  const session = await login(ctx);
  return { ...session, ...(await completeProfile(ctx, session, options)) };
}

// Gets a selfie pose, uploads a selfie and an ID image, and submits them, leaving the user PENDING. Returns the ID image key.
export async function submitIdForReview(ctx: TestContext, session: { accessToken: string }, idLast4 = '1234') {
  await ctx.http().post('/me/id-verification/selfie-pose').set(bearer(session.accessToken)).expect(200);
  const selfieKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/selfie-upload-url');
  const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
  await ctx
    .http()
    .post('/me/id-verification')
    .set(bearer(session.accessToken))
    .send({ idType: 'AADHAAR_MASKED', idLast4, idImageKey, selfieKey })
    .expect(200);
  return idImageKey;
}

// A user whose ID the founders already approved (set directly, the admin flow has its own tests).
export async function loginVerified(ctx: TestContext, options: { gender?: 'MALE' | 'FEMALE' | 'OTHER'; name?: string } = {}) {
  const user = await loginWithCompleteProfile(ctx, options);
  await ctx.prisma.user.update({ where: { id: user.user.id }, data: { verificationStatus: 'APPROVED' } });
  return user;
}
