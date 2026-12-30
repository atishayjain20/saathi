import {
  bearer,
  createTestApp,
  JPEG_BYTES,
  login,
  loginWithCompleteProfile,
  putObjectDirect,
  putToStorage,
  resetDb,
  TestContext,
  uploadImage,
} from './helpers';

describe('/me (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(() => ctx.app.close());

  const yearsAgo = (years: number, dayOffset = 0) => {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() - years);
    d.setUTCDate(d.getUTCDate() + dayOffset);
    return d.toISOString().slice(0, 10);
  };

  describe('GET /me', () => {
    it('returns the exact user shape for a new user', async () => {
      const session = await login(ctx);
      const res = await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200);

      expect(res.body).toEqual({
        id: session.user.id,
        phone: session.phone,
        name: null,
        dob: null,
        gender: null,
        homeCity: null,
        languages: [],
        bio: null,
        travelStyle: null,
        sleepHabit: null,
        smoking: null,
        drinking: null,
        interests: [],
        instagram: null,
        prompts: [],
        photoUrl: null,
        verificationStatus: 'NONE',
        idType: null,
        idNumberMasked: null,
        rejectionReason: null,
        profileComplete: false,
        role: 'USER',
        notifyNewTravellers: true,
      });
    });
  });

  describe('PATCH /me', () => {
    it('updates the profile and returns the user with homeCity as an object', async () => {
      const session = await login(ctx);
      const city = await ctx.prisma.city.create({ data: { name: 'Manali', state: 'Himachal Pradesh' } });

      const res = await ctx
        .http()
        .patch('/me')
        .set(bearer(session.accessToken))
        .send({ name: '  Asha Rao ', dob: '1995-04-10', gender: 'FEMALE', homeCityId: city.id, languages: ['English', 'Hindi'], bio: 'Hill lover' })
        .expect(200);

      expect(res.body).toMatchObject({
        name: 'Asha Rao',
        dob: '1995-04-10',
        gender: 'FEMALE',
        homeCity: { id: city.id, name: 'Manali', state: 'Himachal Pradesh' },
        languages: ['English', 'Hindi'],
        bio: 'Hill lover',
        profileComplete: false, // no photo yet
      });
      await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200).expect((r) => expect(r.body.name).toBe('Asha Rao'));
    });

    it('only changes the fields that were sent', async () => {
      const session = await login(ctx);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ name: 'Asha Rao', bio: 'one' }).expect(200);
      const res = await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ bio: 'two' }).expect(200);
      expect(res.body).toMatchObject({ name: 'Asha Rao', bio: 'two' });
    });

    it('clears the bio when it is sent as an empty string', async () => {
      const session = await login(ctx);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ bio: 'something' }).expect(200);
      const res = await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ bio: '' }).expect(200);
      expect(res.body.bio).toBeNull();
    });

    it('is profileComplete only with name, dob, gender, city, photo and a language', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const me = await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200);
      expect(me.body.profileComplete).toBe(true);

      const noLanguages = await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ languages: [] }).expect(200);
      expect(noLanguages.body.profileComplete).toBe(false);
    });

    it.each([
      ['name too short', { name: 'A' }],
      ['name too long', { name: 'A'.repeat(61) }],
      ['dob not a date', { dob: 'tomorrow' }],
      ['dob not ISO', { dob: '10-04-1995' }],
      ['gender unknown', { gender: 'ROBOT' }],
      ['too many languages', { languages: Array(11).fill('Hindi') }],
      ['bio too long', { bio: 'b'.repeat(501) }],
      ['homeCityId not a number', { homeCityId: 'jaipur' }],
      ['unknown field role', { role: 'ADMIN' }],
      ['unknown field verificationStatus', { verificationStatus: 'APPROVED' }],
      ['null name', { name: null }],
    ])('answers 400 for %s', async (_label, body) => {
      const session = await login(ctx);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send(body).expect(400);
    });

    it('rejects a user younger than 18 but accepts one who is exactly 18 today', async () => {
      const session = await login(ctx);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ dob: yearsAgo(18, 1) }).expect(400);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ dob: yearsAgo(18) }).expect(200);
    });

    it('answers 400 for a home city that does not exist', async () => {
      const session = await login(ctx);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ homeCityId: 999999 }).expect(400);
    });

    it('requires login', async () => {
      await ctx.http().patch('/me').send({ name: 'Asha' }).expect(401);
    });
  });

  describe('profile details', () => {
    const details = {
      travelStyle: 'MID_RANGE',
      sleepHabit: 'EARLY_RISER',
      smoking: 'NO',
      drinking: 'SOMETIMES',
      interests: ['TREKKING', 'FOOD'],
      instagram: 'asha.r',
      prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti in winter' }],
    };
    const patch = (session: { accessToken: string }, body: object) => ctx.http().patch('/me').set(bearer(session.accessToken)).send(body);

    it('saves every new field, returns it from PATCH and GET, and keeps profileComplete true', async () => {
      const session = await loginWithCompleteProfile(ctx);

      const res = await patch(session, details).expect(200);
      const me = await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200);

      expect(res.body).toMatchObject({ ...details, profileComplete: true });
      expect(me.body).toMatchObject(details);
    });

    it('keeps every saved value when an old app saves its profile without the new fields', async () => {
      const session = await loginWithCompleteProfile(ctx);
      await patch(session, details).expect(200);

      // The body an old Android build sends: only the fields it knows.
      const res = await patch(session, { name: 'Asha Rao', dob: '1995-04-10', gender: 'FEMALE', languages: ['English'], bio: 'Hello' }).expect(200);

      expect(res.body).toMatchObject({ ...details, bio: 'Hello' });
    });

    it('leaves a user with none of them complete, with empty values', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const me = await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200);
      expect(me.body).toMatchObject({ profileComplete: true, travelStyle: null, interests: [], instagram: null, prompts: [] });
    });

    it('clears each field the documented way and normalises the handle', async () => {
      const session = await loginWithCompleteProfile(ctx);
      expect((await patch(session, { instagram: ' @Asha.R ' }).expect(200)).body.instagram).toBe('asha.r');
      await patch(session, details).expect(200);

      const res = await patch(session, { travelStyle: null, sleepHabit: null, smoking: null, drinking: null, interests: [], instagram: '', prompts: [] }).expect(200);

      expect(res.body).toMatchObject({ travelStyle: null, sleepHabit: null, smoking: null, drinking: null, interests: [], instagram: null, prompts: [] });
    });

    it('does not send an APPROVED user back to PENDING', async () => {
      const session = await loginWithCompleteProfile(ctx);
      await ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'APPROVED' } });
      expect((await patch(session, details).expect(200)).body.verificationStatus).toBe('APPROVED');
    });

    it.each([
      ['a prompt with a phone number', { prompts: [{ promptId: 'ASK_ME', answer: 'call 98765 43210' }] }],
      ['a prompt with a handle', { prompts: [{ promptId: 'ASK_ME', answer: 'find me on insta' }] }],
      ['a bio with a handle', { bio: 'insta: asha.r' }],
      ['a bio with a link', { bio: 'see https://asha.example' }],
      ['an Instagram link instead of a username', { instagram: 'https://instagram.com/asha' }],
      ['an Instagram handle with two dots', { instagram: 'asha..r' }],
      ['six interests', { interests: ['TREKKING', 'FOOD', 'BEACHES', 'CAMPING', 'WILDLIFE', 'FESTIVALS'] }],
      ['an unknown interest', { interests: ['KNITTING'] }],
      ['four prompts', { prompts: ['DREAM_TRIP', 'EVERY_TRIP', 'ASK_ME', 'BEST_TRIP'].map((promptId) => ({ promptId, answer: 'x' })) }],
      ['an unknown prompt', { prompts: [{ promptId: 'SECRET', answer: 'x' }] }],
      ['a 151-character answer', { prompts: [{ promptId: 'ASK_ME', answer: 'x'.repeat(151) }] }],
      ['an unknown smoking value', { smoking: 'CHAIN' }],
      ['a null prompts list', { prompts: null }],
    ])('answers 400 for %s, and saves nothing', async (_label, body) => {
      const session = await loginWithCompleteProfile(ctx);
      await patch(session, { interests: ['FOOD'], ...body }).expect(400);
      expect((await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200)).body).toMatchObject({ interests: [], instagram: null, bio: null });
    });

    it('names the problem in the 400 message', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const res = await patch(session, { prompts: [{ promptId: 'ASK_ME', answer: 'call 98765 43210' }] }).expect(400);
      expect(JSON.stringify(res.body.message)).toContain('Answers cannot include phone numbers, links or social media handles');
    });

    it('leaves an old bio that breaks the rule alone until the next save of that bio', async () => {
      const session = await loginWithCompleteProfile(ctx);
      await ctx.prisma.user.update({ where: { id: session.user.id }, data: { bio: 'insta: old.bio' } });

      await patch(session, { interests: ['FOOD'] }).expect(200); // bio not sent: untouched
      expect((await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200)).body.bio).toBe('insta: old.bio');
      await patch(session, { bio: 'insta: old.bio' }).expect(400);
      await patch(session, { bio: 'Hills and trains' }).expect(200);
    });
  });

  describe('re-check after identity changes', () => {
    it('sends an APPROVED user back to PENDING when name, dob, gender or photo changes, and not for other fields', async () => {
      const session = await loginWithCompleteProfile(ctx);
      const patch = (body: object) => ctx.http().patch('/me').set(bearer(session.accessToken)).send(body).expect(200);
      const approve = () => ctx.prisma.user.update({ where: { id: session.user.id }, data: { verificationStatus: 'APPROVED' } });

      await approve();
      expect((await patch({ bio: 'new bio', languages: ['Hindi'] })).body.verificationStatus).toBe('APPROVED');
      expect((await patch({ name: 'Asha Rao' })).body.verificationStatus).toBe('APPROVED'); // unchanged value

      expect((await patch({ name: 'Asha Rai' })).body.verificationStatus).toBe('PENDING');
      await approve();
      expect((await patch({ dob: '1995-04-11' })).body.verificationStatus).toBe('PENDING');
      await approve();
      expect((await patch({ gender: 'OTHER' })).body.verificationStatus).toBe('PENDING');
      await approve();
      const newPhoto = await uploadImage(ctx, session.accessToken, '/me/photo-upload-url');
      expect((await patch({ photoKey: newPhoto })).body.verificationStatus).toBe('PENDING');
    });
  });

  describe('photo upload', () => {
    it('issues a presigned PUT under photos/<userId>/ that accepts the image', async () => {
      const session = await login(ctx);
      const res = await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png', contentLength: JPEG_BYTES.length }).expect(200);

      expect(res.body.key).toMatch(new RegExp(`^photos/${session.user.id}/[0-9a-f-]{36}\\.png$`));
      expect((await putToStorage(res.body.uploadUrl, 'image/png', JPEG_BYTES)).status).toBe(200);
    });

    it.each(['image/gif', 'application/pdf', 'text/html', ''])('rejects content type %p', async (contentType) => {
      const session = await login(ctx);
      await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType, contentLength: 100 }).expect(400);
    });

    it.each([0, -5, 5 * 1024 * 1024 + 1, 1.5, '100', null, undefined])('rejects contentLength %p', async (contentLength) => {
      const session = await login(ctx);
      await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png', contentLength }).expect(400);
    });

    it('accepts exactly 5 MB', async () => {
      const session = await login(ctx);
      await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png', contentLength: 5 * 1024 * 1024 }).expect(200);
    });

    it('storage refuses an upload whose Content-Type differs from the one requested', async () => {
      const session = await login(ctx);
      const res = await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png', contentLength: 10 }).expect(200);

      const wrongType = await putToStorage(res.body.uploadUrl, 'text/html', Buffer.alloc(10));
      expect(wrongType.status).toBe(403);
      const rightType = await putToStorage(res.body.uploadUrl, 'image/png', Buffer.alloc(10));
      expect(rightType.status).toBe(200);
    });

    it('storage refuses an upload whose size differs from the one requested', async () => {
      const session = await login(ctx);
      const res = await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/png', contentLength: 10 }).expect(200);

      expect((await putToStorage(res.body.uploadUrl, 'image/png', Buffer.alloc(11))).status).toBe(403);
      expect((await putToStorage(res.body.uploadUrl, 'image/png', Buffer.alloc(9))).status).toBe(403);
    });

    it('rejects an attached object whose stored Content-Type is not an image', async () => {
      const session = await login(ctx);
      const key = `photos/${session.user.id}/00000000-0000-4000-8000-0000000000aa.jpg`;
      await putObjectDirect(key, Buffer.from('<script>alert(1)</script>'), 'text/html');

      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ photoKey: key }).expect(400);
    });

    it('rejects an attached object bigger than 5 MB', async () => {
      const session = await login(ctx);
      const key = `photos/${session.user.id}/00000000-0000-4000-8000-0000000000bb.jpg`;
      await putObjectDirect(key, Buffer.alloc(5 * 1024 * 1024 + 1), 'image/jpeg');

      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ photoKey: key }).expect(400);
    });

    it('serves the photo link with the verified image Content-Type', async () => {
      const session = await login(ctx);
      const key = await uploadImage(ctx, session.accessToken, '/me/photo-upload-url');
      const me = await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ photoKey: key }).expect(200);

      expect((await fetch(me.body.photoUrl)).headers.get('content-type')).toBe('image/jpeg');
    });

    it('hides the photo link when the file was swapped after it was attached', async () => {
      const session = await login(ctx);
      const res = await ctx.http().post('/me/photo-upload-url').set(bearer(session.accessToken)).send({ contentType: 'image/jpeg', contentLength: JPEG_BYTES.length }).expect(200);
      expect((await putToStorage(res.body.uploadUrl, 'image/jpeg', JPEG_BYTES)).status).toBe(200);
      const attached = await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ photoKey: res.body.key }).expect(200);
      expect(attached.body.photoUrl).toEqual(expect.any(String));

      // Same key, same size, different bytes, through the still-valid upload link.
      const other = Buffer.from(JPEG_BYTES).fill(0x41, 6);
      expect((await putToStorage(res.body.uploadUrl, 'image/jpeg', other)).status).toBe(200);

      const me = await ctx.http().get('/me').set(bearer(session.accessToken)).expect(200);
      expect(me.body.photoUrl).toBeNull();
    });

    it('accepts the uploaded key in PATCH /me and returns a working presigned photoUrl', async () => {
      const session = await login(ctx);
      const key = await uploadImage(ctx, session.accessToken, '/me/photo-upload-url');

      const res = await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ photoKey: key }).expect(200);

      expect(res.body.photoUrl).toEqual(expect.stringContaining(key));
      expect(res.body).not.toHaveProperty('photoKey');
      const download = await fetch(res.body.photoUrl);
      expect(download.status).toBe(200);
      expect(Buffer.from(await download.arrayBuffer())).toEqual(JPEG_BYTES);
    });

    it('rejects a key that was issued to another user', async () => {
      const owner = await login(ctx);
      const attacker = await login(ctx);
      const key = await uploadImage(ctx, owner.accessToken, '/me/photo-upload-url');

      await ctx.http().patch('/me').set(bearer(attacker.accessToken)).send({ photoKey: key }).expect(400);
    });

    it.each(['ids/someone/x.jpg', '../photos/x.jpg', 'photos/../ids/x.jpg'])('rejects the made-up key %p', async (photoKey) => {
      const session = await login(ctx);
      await ctx.http().patch('/me').set(bearer(session.accessToken)).send({ photoKey }).expect(400);
    });

    it('rejects a key under the user\'s own prefix that was never issued or uploaded', async () => {
      const session = await login(ctx);
      await ctx
        .http()
        .patch('/me')
        .set(bearer(session.accessToken))
        .send({ photoKey: `photos/${session.user.id}/00000000-0000-4000-8000-000000000000.jpg` })
        .expect(400);
    });
  });
});
