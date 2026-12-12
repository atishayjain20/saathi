import { bearer, createTestApp, JPEG_BYTES, login, loginWithCompleteProfile, putObjectDirect, resetDb, TestContext, uploadImage } from './helpers';

describe('ID verification (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(() => ctx.app.close());

  const submit = (token: string, body: object) =>
    ctx.http().post('/me/id-verification').set(bearer(token)).send(body);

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

  it('happy path: stores type and masked number, sets PENDING, and keeps no full number', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');

    const res = await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '1234', idImageKey }).expect(200);

    expect(res.body).toMatchObject({
      verificationStatus: 'PENDING',
      idType: 'AADHAAR_MASKED',
      idNumberMasked: 'XXXX-XXXX-1234',
    });
    expect(res.body).not.toHaveProperty('idImageKey');
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    expect(row).toMatchObject({ idNumberMasked: 'XXXX-XXXX-1234', idImageKey, verificationStatus: 'PENDING' });
    expect(row.idImageEtag).toEqual(expect.any(String)); // lets an admin view detect a swapped file
  });

  it('upper-cases letters in the last four characters', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    const res = await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '56ab', idImageKey }).expect(200);
    expect(res.body.idNumberMasked).toBe('XXXX-XXXX-56AB');
  });

  it('answers 409 when the profile is not complete', async () => {
    const session = await login(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    await submit(session.accessToken, { idType: 'VOTER_ID', idLast4: '1234', idImageKey }).expect(409);
  });

  it('answers 409 when the status is already PENDING or APPROVED', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    const body = { idType: 'DRIVING_LICENCE', idLast4: '1234', idImageKey };

    await submit(session.accessToken, body).expect(200);
    await submit(session.accessToken, body).expect(409); // PENDING

    await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'APPROVED' } });
    await submit(session.accessToken, body).expect(409);
  });

  it('lets a REJECTED user submit again', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'REJECTED' } });

    const res = await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '9876', idImageKey }).expect(200);
    expect(res.body.verificationStatus).toBe('PENDING');
  });

  it('rejects a full ID number and any extra number field, and stores nothing', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');

    await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '123456789012', idImageKey }).expect(400);
    await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '123', idImageKey }).expect(400);
    await submit(session.accessToken, { idType: 'AADHAAR_MASKED', idLast4: '1234', idNumber: '123456789012', idImageKey }).expect(400);

    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: session.user.id } });
    expect(row).toMatchObject({ verificationStatus: 'NONE', idNumberMasked: null, idType: null });
  });

  it('rejects an unknown idType and a missing image key', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const idImageKey = await uploadImage(ctx, session.accessToken, '/me/id-verification/upload-url');
    await submit(session.accessToken, { idType: 'PAN', idLast4: '1234', idImageKey }).expect(400);
    await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234' }).expect(400);
  });

  it('rejects an image key issued to another user, a photo key, or a file that was never uploaded', async () => {
    const owner = await loginWithCompleteProfile(ctx);
    const attacker = await loginWithCompleteProfile(ctx);
    const ownersId = await uploadImage(ctx, owner.accessToken, '/me/id-verification/upload-url');
    const attackersPhoto = await uploadImage(ctx, attacker.accessToken, '/me/photo-upload-url');
    const body = { idType: 'PASSPORT', idLast4: '1234' };

    await submit(attacker.accessToken, { ...body, idImageKey: ownersId }).expect(400);
    await submit(attacker.accessToken, { ...body, idImageKey: attackersPhoto }).expect(400);
    await submit(attacker.accessToken, {
      ...body,
      idImageKey: `ids/${attacker.user.id}/00000000-0000-4000-8000-000000000000.jpg`,
    }).expect(400);
  });

  it('rejects an ID image whose stored Content-Type is not an image, and requires contentLength for the upload link', async () => {
    const session = await loginWithCompleteProfile(ctx);
    const key = `ids/${session.user.id}/00000000-0000-4000-8000-0000000000cc.jpg`;
    await putObjectDirect(key, JPEG_BYTES, 'text/html');
    await submit(session.accessToken, { idType: 'PASSPORT', idLast4: '1234', idImageKey: key }).expect(400);

    await ctx.http().post('/me/id-verification/upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png' }).expect(400);
  });

  it('requires login', async () => {
    await ctx.http().post('/me/id-verification').send({}).expect(401);
    await ctx.http().post('/me/id-verification/upload-url').send({ contentType: 'image/png', contentLength: 100 }).expect(401);
  });
});
