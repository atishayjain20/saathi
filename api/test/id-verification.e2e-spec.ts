import { SELFIE_POSES } from '../src/users/selfie-poses';
import { bearer, createTestApp, JPEG_BYTES, login, loginWithCompleteProfile, putObjectDirect, putToStorage, resetDb, TestContext, uploadImage } from './helpers';

const OLD_CLIENT_MESSAGE = 'Update Saathi to the latest version to verify your ID. We now also need a selfie.';

describe('ID verification (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(() => ctx.app.close());

  const submit = (token: string, body: object) =>
    ctx.http().post('/me/id-verification').set(bearer(token)).send(body);
  const askForPose = (token: string) => ctx.http().post('/me/id-verification/selfie-pose').set(bearer(token));

  // What the app does before it submits: ask for a pose, upload the selfie and the ID image.
  const readyToSubmit = async (session: { accessToken: string }) => {
    await askForPose(session.accessToken).expect(200);
    const selfieKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/selfie-upload-url');
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    return { idImageKey, selfieKey };
  };

  it('issues a presigned PUT under ids/<userId>/', async () => {
    const session = await login(ctx);
    const res = await ctx
      .http()
      .post('/me/id-verification/upload-url')
      .set(bearer(session.accessToken))
      .send({ contentType: 'image/webp', contentLength: 100 })
      .expect(200);
    expect(res.body.key).toMatch(new RegExp(`^ids/${session.user.id}/[0-9a-f-]{36}\\.webp$`));
    expect(res.body.uploadUrl).toEqual(expect.stringContaining('saathi-private'));
  });

  it('rejects non-image content types for the ID upload', async () => {
    const session = await login(ctx);
    await ctx
      .http()
      .post('/me/id-verification/upload-url')
      .set(bearer(session.accessToken))
      .send({ contentType: 'application/pdf', contentLength: 100 })
      .expect(400);
  });

  describe('selfie upload URL', () => {
    it('issues a presigned PUT under selfies/<userId>/', async () => {
      const session = await login(ctx);
      const res = await ctx
        .http()
        .post('/me/id-verification/selfie-upload-url')
        .set(bearer(session.accessToken))
        .send({ contentType: 'image/jpeg', contentLength: 100 })
        .expect(200);
      expect(res.body.key).toMatch(new RegExp(`^selfies/${session.user.id}/[0-9a-f-]{36}\\.jpg$`));
      expect(res.body.uploadUrl).toEqual(expect.stringContaining('saathi-private'));
    });

    it('rejects non-image types, a missing size and a missing login', async () => {
      const session = await login(ctx);
      const post = () => ctx.http().post('/me/id-verification/selfie-upload-url');
      await post().set(bearer(session.accessToken)).send({ contentType: 'application/pdf', contentLength: 100 }).expect(400);
      await post().set(bearer(session.accessToken)).send({ contentType: 'image/png' }).expect(400);
      await post().send({ contentType: 'image/png', contentLength: 100 }).expect(401);
    });

    it('storage refuses an upload whose size or Content-Type differs from the signed one', async () => {
      const session = await login(ctx);
      const res = await ctx
        .http()
        .post('/me/id-verification/selfie-upload-url')
        .set(bearer(session.accessToken))
        .send({ contentType: 'image/png', contentLength: 10 })
        .expect(200);
      expect((await putToStorage(res.body.uploadUrl, 'image/png', Buffer.alloc(11))).status).toBe(403);
      expect((await putToStorage(res.body.uploadUrl, 'text/html', Buffer.alloc(10))).status).toBe(403);
      expect((await putToStorage(res.body.uploadUrl, 'image/png', Buffer.alloc(10))).status).toBe(200);
    });
  });

  describe('selfie pose', () => {
    it('picks a pose from the fixed list, stores it, and returns its text', async () => {
      const session = await loginWithCompleteProfile(ctx);

      const res = await askForPose(session.accessToken).expect(200);

      expect(Object.keys(res.body).sort()).toEqual(['pose', 'text']);
      expect(Object.keys(SELFIE_POSES)).toContain(res.body.pose);
      expect(res.body.text).toBe(SELFIE_POSES[res.body.pose as keyof typeof SELFIE_POSES]);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } })).selfiePose).toBe(res.body.pose);
    });

    it('gives the same pose again while no selfie is attached (a retake, a second tab), however often it is asked', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const first = (await askForPose(session.accessToken).expect(200)).body;
      for (let i = 0; i < 12; i++) expect((await askForPose(session.accessToken).expect(200)).body).toEqual(first);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } })).selfiePose).toBe(first.pose);
    });

    it('draws a new pose and detaches the old selfie once a rejected submission used the pose', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const { idImageKey, selfieKey } = await readyToSubmit(session);
      await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', idImageKey, selfieKey }).expect(200);
      await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'REJECTED', rejectionReason: 'blurry' } });
      const res = (await askForPose(session.accessToken).expect(200)).body;

      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
      expect(row).toMatchObject({ selfiePose: res.pose, selfieKey: null, selfieEtag: null });
      expect((await askForPose(session.accessToken).expect(200)).body).toEqual(res); // and it sticks
    });

    it('answers 409 when the profile is not complete, and 401 without a login', async () => {
      const session = await login(ctx);
      await askForPose(session.accessToken).expect(409);
      await ctx.http().post('/me/id-verification/selfie-pose').expect(401);
    });

    it('answers 409 once the ID is PENDING or APPROVED, and keeps the pose that was submitted', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const { idImageKey, selfieKey } = await readyToSubmit(session);
      await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', idImageKey, selfieKey }).expect(200);
      const submitted = (await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } })).selfiePose;

      await askForPose(session.accessToken).expect(409);
      await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'APPROVED' } });
      await askForPose(session.accessToken).expect(409);

      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
      expect(row).toMatchObject({ selfiePose: submitted, selfieKey });
    });
  });

  it('happy path: stores type and masked number, the selfie key with its ETag and the pose, sets PENDING, and keeps no full number', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const { idImageKey, selfieKey } = await readyToSubmit(session);
    const pose = (await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } })).selfiePose;

    const res = await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '1234', idImageKey, selfieKey }).expect(200);

    expect(res.body).toMatchObject({
      verificationStatus: 'PENDING',
      idType: 'AADHAAR_MASKED',
      idNumberMasked: 'XXXX-XXXX-1234',
    });
    expect(res.body).not.toHaveProperty('idImageKey');
    expect(JSON.stringify(res.body)).not.toMatch(/selfie/i); // the user view never shows the selfie or its pose
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    expect(row).toMatchObject({ idNumberMasked: 'XXXX-XXXX-1234', idImageKey, verificationStatus: 'PENDING', selfieKey, selfiePose: pose });
    expect(row.idImageEtag).toEqual(expect.any(String)); // lets an admin view detect a swapped file
    expect(row.selfieEtag).toEqual(expect.any(String));
  });

  it('upper-cases letters in the last four characters', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const { idImageKey, selfieKey } = await readyToSubmit(session);
    const res = await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '56ab', idImageKey, selfieKey }).expect(200);
    expect(res.body.idNumberMasked).toBe('XXXX-XXXX-56AB');
  });

  it('answers 409 when the profile is not complete', async () => {
    const session = await login(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    const selfieKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/selfie-upload-url');
    await submit(session.accessToken, { idType: 'VOTER_ID', idLast4: '1234', idImageKey, selfieKey }).expect(409);
  });

  it('answers 409 when the status is already PENDING or APPROVED', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const { idImageKey, selfieKey } = await readyToSubmit(session);
    const body = { idType: 'DRIVING_LICENCE', idLast4: '1234', idImageKey, selfieKey };

    await submit(session.accessToken, body).expect(200);
    await submit(session.accessToken, body).expect(409); // PENDING

    await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'APPROVED' } });
    await submit(session.accessToken, body).expect(409);
  });

  it('lets a REJECTED user submit again, but only with a new pose and a new selfie', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const first = await readyToSubmit(session);
    await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '9876', ...first }).expect(200);
    await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'REJECTED' } });

    // The pose of the first submission is used up: the old selfie cannot be sent again, and a new one needs a new pose.
    const again = { idType: 'PASSPORT', idLast4: '9876', idImageKey: first.idImageKey, selfieKey: first.selfieKey };
    expect((await submit(session.accessToken, again).expect(409)).body.message).toBe('Take your selfie again');
    const newSelfie = await uploadImage(ctx, session.accessToken, '/me/id-verification/selfie-upload-url');
    expect((await submit(session.accessToken, { ...again, selfieKey: newSelfie }).expect(409)).body.message).toBe('Take your selfie again');

    await askForPose(session.accessToken).expect(200);
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    expect(row).toMatchObject({ selfieKey: null, selfieEtag: null });
    const res = await submit(session.accessToken, { ...again, selfieKey: newSelfie }).expect(200);
    expect(res.body.verificationStatus).toBe('PENDING');
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } })).selfieKey).toBe(newSelfie);
  });

  describe('an app from before selfies', () => {
    it('answers 400 with the update message when selfieKey is missing, and stores nothing', async () => {
      const session = await loginWithCompleteProfile(ctx);
      await askForPose(session.accessToken).expect(200);
      const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');

      const res = await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '1234', idImageKey }).expect(400);

      expect(res.body.message).toBe(OLD_CLIENT_MESSAGE);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
      expect(row).toMatchObject({ verificationStatus: 'NONE', idImageKey: null, idNumberMasked: null });
    });

    it('gets the same message when it never asked for a pose', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
      const res = await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '1234', idImageKey }).expect(400);
      expect(res.body.message).toBe(OLD_CLIENT_MESSAGE);
    });

    it('leaves a user who is already APPROVED approved, and PENDING pending', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
      const body = { idType: 'AADHAAR_MASKED', idLast4: '1234', idImageKey };

      for (const status of ['APPROVED', 'PENDING'] as const) {
        await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: status } });
        await submit(session.accessToken, body).expect(409);
        const me = await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200);
        expect(me.body.verificationStatus).toBe(status);
      }
    });
  });

  it('answers 409 "Take your selfie again" when no pose was issued, and stores nothing', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const selfieKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/selfie-upload-url');
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');

    const res = await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', idImageKey, selfieKey }).expect(409);

    expect(res.body.message).toBe('Take your selfie again');
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } })).verificationStatus).toBe('NONE');
  });

  it('rejects a full ID number and any extra number field, and stores nothing', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const { idImageKey, selfieKey } = await readyToSubmit(session);

    await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '123456789012', idImageKey, selfieKey }).expect(400);
    await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '123', idImageKey, selfieKey }).expect(400);
    await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '1234', idNumber: '123456789012', idImageKey, selfieKey }).expect(400);

    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    expect(row).toMatchObject({ verificationStatus: 'NONE', idNumberMasked: null, idType: null, selfieKey: null });
  });

  it('rejects an unknown idType and a missing image key', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const { idImageKey, selfieKey } = await readyToSubmit(session);
    await submit(session.accessToken, { idType: 'PAN', idLast4: '1234', idImageKey, selfieKey }).expect(400);
    await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', selfieKey }).expect(400);
  });

  it('rejects an image key issued to another user, a photo key, or a file that was never uploaded', async () => {
    const owner = await loginWithCompleteProfile(ctx);
    const attacker = await loginWithCompleteProfile(ctx);
    const ownersId = await uploadImage(ctx, owner.accessToken, '/me/id-verification/upload-url');
    const attackersPhoto = await uploadImage(ctx, attacker.accessToken, '/me/photo-upload-url');
    const { selfieKey } = await readyToSubmit(attacker);
    const body = { idType: 'PASSPORT', idLast4: '1234', selfieKey };

    await submit(attacker.accessToken, { ...body, idImageKey: ownersId }).expect(400);
    await submit(attacker.accessToken, { ...body, idImageKey: attackersPhoto }).expect(400);
    await submit(attacker.accessToken, {
      ...body,
      idImageKey: `ids/${attacker.user.id}/00000000-0000-4000-8000-000000000000.jpg`,
    }).expect(400);
  });

  it('rejects a selfie key issued to another user, from another folder, or never uploaded (ownership)', async () => {
    const owner = await loginWithCompleteProfile(ctx);
    const attacker = await loginWithCompleteProfile(ctx);
    const ownersSelfie = await uploadImage(ctx, owner.accessToken, '/me/id-verification/selfie-upload-url');
    const { idImageKey, selfieKey: attackersSelfie } = await readyToSubmit(attacker);
    const attackersPhoto = await uploadImage(ctx, attacker.accessToken, '/me/photo-upload-url');
    const body = { idType: 'PASSPORT', idLast4: '1234', idImageKey };

    for (const selfieKey of [
      ownersSelfie,
      idImageKey, // the ID image is not a selfie
      attackersPhoto,
      `selfies/${attacker.user.id}/00000000-0000-4000-8000-000000000000.jpg`, // never uploaded
    ]) {
      const res = await submit(attacker.accessToken, { ...body, selfieKey }).expect(400);
      expect(res.body.message).not.toBe(OLD_CLIENT_MESSAGE);
    }
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: attacker.user.id } })).verificationStatus).toBe('NONE');

    await submit(attacker.accessToken, { ...body, selfieKey: attackersSelfie }).expect(200); // the user's own key works
  });

  it('rejects a selfie whose stored Content-Type is not an image', async () => {
    const session = await loginWithCompleteProfile(ctx);
    await askForPose(session.accessToken).expect(200);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    const selfieKey = `selfies/${session.user.id}/00000000-0000-4000-8000-0000000000dd.jpg`;
    await putObjectDirect(selfieKey, JPEG_BYTES, 'text/html');
    await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', idImageKey, selfieKey }).expect(400);
  });

  it('rejects an ID image whose stored Content-Type is not an image, and requires contentLength for the upload link', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const { selfieKey } = await readyToSubmit(session);
    const key = `ids/${session.user.id}/00000000-0000-4000-8000-0000000000cc.jpg`;
    await putObjectDirect(key, JPEG_BYTES, 'text/html');
    await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', idImageKey: key, selfieKey }).expect(400);

    await ctx.http().post('/me/id-verification/upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png' }).expect(400);
  });

  it('requires login', async () => {
    await ctx.http().post('/me/id-verification').send({}).expect(401);
    await ctx.http().post('/me/id-verification/upload-url').send({ contentType: 'image/png', contentLength: 100 }).expect(401);
  });
});
