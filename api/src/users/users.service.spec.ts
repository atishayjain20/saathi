import { BadRequestException, ConflictException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { UpdateMeDto } from './dto';
import { SELFIE_POSES } from './selfie-poses';
import { UsersService } from './users.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PHONE_SECRET = 'phone-secret-phone-secret-phone-secret';
const phoneHashOf = (phone: string) => createHmac('sha256', PHONE_SECRET).update(phone).digest('hex');
const PHOTO = `photos/${USER_ID}/22222222-2222-4222-8222-222222222222.jpg`;
const OLD_PHOTO = `photos/${USER_ID}/33333333-3333-4333-8333-333333333333.jpg`;

function setup(userOverrides = {}) {
  const user = {
    id: USER_ID,
    phone: '+919876543210',
    name: 'Asha Rao',
    dob: new Date('1995-04-10T00:00:00Z'),
    gender: 'FEMALE',
    homeCityId: 1,
    homeCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
    languages: ['English'],
    bio: null,
    photoKey: OLD_PHOTO,
    photoEtag: '"old"',
    role: 'USER',
    verificationStatus: 'APPROVED',
    idType: null,
    idNumberMasked: null,
    idImageKey: null,
    idImageEtag: null,
    selfieKey: null,
    selfieEtag: null,
    selfiePose: null,
    rejectionReason: null,
    bannedAt: null,
    ...userOverrides,
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      update: jest.fn().mockResolvedValue(user),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue(user),
      count: jest.fn().mockResolvedValue(0),
    },
    city: { findUnique: jest.fn().mockResolvedValue({ id: 1 }) },
    tripMember: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(),
  };
  const storage = {
    assertImageUploaded: jest.fn().mockResolvedValue('"new-etag"'),
    createViewUrl: jest.fn().mockResolvedValue(null),
    deleteUserFiles: jest.fn().mockResolvedValue(undefined),
    createUploadUrl: jest.fn().mockResolvedValue({ uploadUrl: 'https://upload', key: 'k' }),
  };
  const config = {
    get: (name: string) => (name === 'ADMIN_PHONES' ? '+919999999999, +919888888888' : undefined),
    getOrThrow: () => PHONE_SECRET,
  };
  const realtime = { disconnectUser: jest.fn(), emitCancelled: jest.fn(), emit: jest.fn() };
  const service = new UsersService(prisma as never, storage as never, config as never, realtime as never);
  const sentData = () => prisma.user.update.mock.calls[0][0].data;
  // The selfie routes write with updateMany: the where is the race guard, so tests read the whole call.
  const sentWrite = () => prisma.user.updateMany.mock.calls[0][0];
  return { service, prisma, storage, realtime, sentData, sentWrite };
}

describe('UsersService.updateMe re-check rule', () => {
  it.each([
    ['name', { name: 'Asha Rai' }],
    ['dob', { dob: '1995-04-11' }],
    ['gender', { gender: 'OTHER' as const }],
    ['photo', { photoKey: PHOTO }],
  ] as [string, UpdateMeDto][])('sends an APPROVED user back to PENDING when %s changes', async (_field, dto) => {
    const { service, sentData } = setup({ verificationStatus: 'APPROVED' });
    await service.updateMe(USER_ID, dto);
    expect(sentData().verificationStatus).toBe('PENDING');
  });

  it('keeps a PENDING user PENDING when identity fields change', async () => {
    const { service, sentData } = setup({ verificationStatus: 'PENDING' });
    await service.updateMe(USER_ID, { name: 'Asha Rai' });
    expect(sentData().verificationStatus).toBe('PENDING');
  });

  it.each(['NONE', 'REJECTED'])('does not touch the status of a %s user', async (status) => {
    const { service, sentData } = setup({ verificationStatus: status });
    await service.updateMe(USER_ID, { name: 'Asha Rai' });
    expect(sentData().verificationStatus).toBeUndefined();
  });

  it('leaves an APPROVED user APPROVED when other fields change or values are re-sent unchanged', async () => {
    const { service, sentData, storage } = setup({ verificationStatus: 'APPROVED' });
    storage.assertImageUploaded.mockResolvedValue('"old"'); // same file, same ETag
    await service.updateMe(USER_ID, { bio: 'new bio', languages: ['Hindi'], homeCityId: 1, name: 'Asha Rao', dob: '1995-04-10', gender: 'FEMALE' as const, photoKey: OLD_PHOTO });
    expect(sentData().verificationStatus).toBeUndefined();
  });
});

describe('UsersService.updateMe profile details', () => {
  const allDetails = {
    travelStyle: 'MID_RANGE',
    sleepHabit: 'NIGHT_OWL',
    smoking: 'NO',
    drinking: 'SOMETIMES',
    interests: ['TREKKING', 'FOOD'],
    instagram: 'asha.r',
    prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti in winter' }],
  } as UpdateMeDto;

  it('writes every new field and returns them in the view', async () => {
    const { service, sentData, prisma } = setup();
    // The update returns the row as saved, so the view shows what was written.
    prisma.user.update.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: USER_ID, homeCity: null, languages: [], ...data }));

    const view = await service.updateMe(USER_ID, allDetails);

    expect(sentData()).toMatchObject(allDetails);
    expect(view).toMatchObject(allDetails);
  });

  it('turns an empty handle into null, clears a single choice with null and the lists with []', async () => {
    const { service, sentData } = setup();

    await service.updateMe(USER_ID, { instagram: '', travelStyle: null, smoking: null, interests: [], prompts: [] } as UpdateMeDto);

    expect(sentData()).toMatchObject({ instagram: null, travelStyle: null, smoking: null, interests: [], prompts: [] });
  });

  it('leaves every new field out of the update when the client sends none (an old app)', async () => {
    const { service, sentData } = setup();

    await service.updateMe(USER_ID, { bio: 'Hello' });

    const data = sentData();
    for (const key of ['travelStyle', 'sleepHabit', 'smoking', 'drinking', 'interests', 'instagram', 'prompts']) expect(data[key]).toBeUndefined();
  });

  it('does not send an APPROVED user back to PENDING when only these fields change', async () => {
    const { service, sentData } = setup({ verificationStatus: 'APPROVED' });

    await service.updateMe(USER_ID, allDetails);

    expect(sentData().verificationStatus).toBeUndefined();
  });

  it('shows the defaults for a user who has set none, and keeps profileComplete', async () => {
    const { service } = setup({ travelStyle: null, sleepHabit: null, smoking: null, drinking: null, interests: [], instagram: null, prompts: [] });

    expect(await service.getMe(USER_ID)).toMatchObject({
      travelStyle: null,
      sleepHabit: null,
      smoking: null,
      drinking: null,
      interests: [],
      instagram: null,
      prompts: [],
      profileComplete: true,
    });
  });
});

describe('UsersService.updateMe: a swapped photo file counts as a new photo', () => {
  it('sends an APPROVED user back to PENDING when the same photoKey now has a different ETag', async () => {
    const { service, storage, sentData } = setup({ verificationStatus: 'APPROVED' });
    storage.assertImageUploaded.mockResolvedValue('"swapped"');

    await service.updateMe(USER_ID, { photoKey: OLD_PHOTO });

    expect(sentData()).toMatchObject({ verificationStatus: 'PENDING', photoEtag: '"swapped"' });
  });
});

describe('UsersService.loadActiveUser (runs on every authenticated request)', () => {
  const row = (overrides = {}) => ({ id: USER_ID, phone: '+919876543210', role: 'USER', bannedAt: null, ...overrides });

  it('returns id and role of an active user', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row());
    await expect(service.loadActiveUser(USER_ID)).resolves.toEqual({ id: USER_ID, role: 'USER' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('answers 401 for a user that no longer exists', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(null);
    await expect(service.loadActiveUser(USER_ID)).rejects.toMatchObject({ status: 401 });
  });

  it('answers 401 for a deleted user', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row({ phone: null, deletedAt: new Date() }));
    await expect(service.loadActiveUser(USER_ID)).rejects.toMatchObject({ status: 401 });
  });

  it('lets a banned user through only when the route allows it (deleting their own account)', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row({ bannedAt: new Date() }));

    await expect(service.loadActiveUser(USER_ID, true)).resolves.toEqual({ id: USER_ID, role: 'USER' });
    await expect(service.loadActiveUser(USER_ID)).rejects.toMatchObject({ status: 403 });
  });

  it('still answers 401 for a deleted user on a route that allows banned users', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row({ deletedAt: new Date() }));
    await expect(service.loadActiveUser(USER_ID, true)).rejects.toMatchObject({ status: 401 });
  });

  it('answers 403 for a banned user', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row({ bannedAt: new Date() }));
    const error = await service.loadActiveUser(USER_ID).catch((e) => e);
    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toEqual({ statusCode: 403, message: 'Your account has been suspended', error: 'Forbidden', code: 'ACCOUNT_SUSPENDED' });
  });

  it('makes a phone listed in ADMIN_PHONES an ADMIN', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row({ phone: '+919888888888' }));
    await expect(service.loadActiveUser(USER_ID)).resolves.toEqual({ id: USER_ID, role: 'ADMIN' });
    expect(prisma.user.update.mock.calls[0][0]).toMatchObject({ where: { id: USER_ID }, data: { role: 'ADMIN' } });
  });

  it('takes ADMIN away from a phone that was removed from ADMIN_PHONES', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(row({ role: 'ADMIN' }));
    await expect(service.loadActiveUser(USER_ID)).resolves.toEqual({ id: USER_ID, role: 'USER' });
    expect(prisma.user.update.mock.calls[0][0].data).toEqual({ role: 'USER' });
  });
});

describe('UsersService ID verification and rejection reason', () => {
  const idImageKey = `ids/${USER_ID}/44444444-4444-4444-8444-444444444444.jpg`;
  const selfieKey = `selfies/${USER_ID}/55555555-5555-4555-8555-555555555555.jpg`;

  it('stamps idSubmittedAt and clears an earlier rejection reason on a new submission', async () => {
    const { service, sentWrite } = setup({ verificationStatus: 'REJECTED', rejectionReason: 'blurry', selfiePose: 'THUMBS_UP' });
    await service.submitIdVerification(USER_ID, { idType: 'PASSPORT', idLast4: '1234', idImageKey, selfieKey });
    expect(sentWrite().data).toMatchObject({ idSubmittedAt: expect.any(Date), rejectionReason: null });
  });

  it('shows rejectionReason in the user view', async () => {
    const { service } = setup({ verificationStatus: 'REJECTED', rejectionReason: 'ID photo is blurry' });
    await expect(service.getMe(USER_ID)).resolves.toMatchObject({ verificationStatus: 'REJECTED', rejectionReason: 'ID photo is blurry' });
  });
});

describe('UsersService selfie pose and selfie on submit', () => {
  const idImageKey = `ids/${USER_ID}/44444444-4444-4444-8444-444444444444.jpg`;
  const selfieKey = `selfies/${USER_ID}/55555555-5555-4555-8555-555555555555.jpg`;
  const OLD_CLIENT_MESSAGE = 'Update Saathi to the latest version to verify your ID. We now also need a selfie.';
  const dto = { idType: 'PASSPORT' as const, idLast4: '1234', idImageKey, selfieKey };

  describe('issueSelfiePose', () => {
    it.each(['NONE', 'REJECTED'])('picks a pose from the list, stores it and returns its text for a %s user with no pose yet', async (status) => {
      const { service, sentWrite } = setup({ verificationStatus: status });
      const result = await service.issueSelfiePose(USER_ID);
      expect(Object.keys(SELFIE_POSES)).toContain(result.pose);
      expect(result.text).toBe(SELFIE_POSES[result.pose as keyof typeof SELFIE_POSES]);
      expect(sentWrite().data.selfiePose).toBe(result.pose);
    });

    it('writes only while the user is still NONE or REJECTED (a submit that landed in between makes the write match nothing)', async () => {
      const { service, sentWrite } = setup({ verificationStatus: 'NONE' });
      await service.issueSelfiePose(USER_ID);
      expect(sentWrite().where).toEqual({ id: USER_ID, verificationStatus: { in: ['NONE', 'REJECTED'] } });
    });

    it('answers 409 and returns no pose when a submit landed between the check and the write (count 0)', async () => {
      const { service, prisma } = setup({ verificationStatus: 'NONE' });
      prisma.user.updateMany.mockResolvedValue({ count: 0 });
      const error = await service.issueSelfiePose(USER_ID).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.message).toBe('ID verification is already pending or approved');
    });

    it('returns the pose it already issued, without a write, while no selfie is attached (no re-roll, no two-tab overwrite)', async () => {
      const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
      await expect(service.issueSelfiePose(USER_ID)).resolves.toEqual({ pose: 'THUMBS_UP', text: SELFIE_POSES.THUMBS_UP });
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('draws a new pose and detaches the selfie of an earlier submission (a used pose cannot be reused)', async () => {
      const { service, sentWrite } = setup({ verificationStatus: 'REJECTED', selfiePose: 'THUMBS_UP', selfieKey, selfieEtag: '"s"' });
      await service.issueSelfiePose(USER_ID);
      expect(sentWrite().data).toMatchObject({ selfieKey: null, selfieEtag: null });
    });

    it.each(['PENDING', 'APPROVED'])('answers 409 and keeps the pose for a %s user (a pose cannot be swapped under a submitted selfie)', async (status) => {
      const { service, prisma } = setup({ verificationStatus: status, selfiePose: 'THUMBS_UP', selfieKey });
      await expect(service.issueSelfiePose(USER_ID)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    });

    it('answers 409 when the profile is not complete', async () => {
      const { service, prisma } = setup({ verificationStatus: 'NONE', photoKey: null });
      await expect(service.issueSelfiePose(USER_ID)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('submitIdVerification write', () => {
    it('writes only while the user is NONE or REJECTED, with the pose that was read and no selfie attached', async () => {
      const { service, sentWrite } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
      await service.submitIdVerification(USER_ID, dto);
      expect(sentWrite().where).toEqual({ id: USER_ID, verificationStatus: { in: ['NONE', 'REJECTED'] }, selfiePose: 'THUMBS_UP', selfieKey: null });
    });

    it('answers 409 "Take your selfie again" when a pose request changed the user during the storage checks (count 0)', async () => {
      const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
      prisma.user.updateMany.mockResolvedValue({ count: 0 });
      const error = await service.submitIdVerification(USER_ID, dto).catch((e) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect(error.message).toBe('Take your selfie again');
    });

    it('re-reads the user after the write and returns its view', async () => {
      const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
      const result = await service.submitIdVerification(USER_ID, dto);
      expect(result).toMatchObject({ id: USER_ID });
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  it('asks an old client (no selfieKey) to update, with the founder wording, and writes nothing', async () => {
    const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
    const error = await service.submitIdVerification(USER_ID, { idType: 'PASSPORT', idLast4: '1234', idImageKey }).catch((e) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.message).toBe(OLD_CLIENT_MESSAGE);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('answers 409, not the update message, to a user who is already APPROVED or PENDING, and writes nothing', async () => {
    for (const status of ['APPROVED', 'PENDING']) {
      const { service, prisma } = setup({ verificationStatus: status });
      await expect(service.submitIdVerification(USER_ID, { idType: 'PASSPORT', idLast4: '1234', idImageKey })).rejects.toBeInstanceOf(ConflictException);
      await expect(service.submitIdVerification(USER_ID, dto)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
    }
  });

  it('answers 409 "Take your selfie again" when no pose was issued', async () => {
    const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: null });
    await expect(service.submitIdVerification(USER_ID, dto)).rejects.toThrow('Take your selfie again');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('answers 409 when the pose was already used by an earlier submission (selfie still attached)', async () => {
    const { service, prisma } = setup({ verificationStatus: 'REJECTED', selfiePose: 'THUMBS_UP', selfieKey: `selfies/${USER_ID}/66666666-6666-4666-8666-666666666666.jpg`, selfieEtag: '"old"' });
    await expect(service.submitIdVerification(USER_ID, dto)).rejects.toThrow('Take your selfie again');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['another user', 'selfies/22222222-2222-4222-8222-222222222222/55555555-5555-4555-8555-555555555555.jpg'],
    ['the ids folder', `ids/${USER_ID}/55555555-5555-4555-8555-555555555555.jpg`],
    ['the photos folder', `photos/${USER_ID}/55555555-5555-4555-8555-555555555555.jpg`],
    ['a made-up name', `selfies/${USER_ID}/x.jpg`],
  ])('refuses a selfie key from %s with 400', async (_name, key) => {
    const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
    await expect(service.submitIdVerification(USER_ID, { ...dto, selfieKey: key })).rejects.toThrow('Unknown upload key');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an ID image key that points into the selfies folder', async () => {
    const { service, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
    await expect(service.submitIdVerification(USER_ID, { ...dto, idImageKey: selfieKey })).rejects.toThrow('Unknown upload key');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('passes on the storage error when the selfie was never uploaded', async () => {
    const { service, storage, prisma } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
    storage.assertImageUploaded.mockResolvedValueOnce('"id"').mockRejectedValueOnce(new BadRequestException('Upload the image first'));
    await expect(service.submitIdVerification(USER_ID, dto)).rejects.toThrow('Upload the image first');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the issued pose with the submission', async () => {
    const { service, sentWrite } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
    await service.submitIdVerification(USER_ID, dto);
    expect(sentWrite().data).not.toHaveProperty('selfiePose');
  });

  it('signs selfie uploads into the selfies folder, like the ID image', async () => {
    const { service, storage } = setup();
    await service.createUploadUrl('selfies', USER_ID, { contentType: 'image/jpeg', contentLength: 1000 });
    expect(storage.createUploadUrl).toHaveBeenCalledWith('selfies', USER_ID, 'image/jpeg', 1000);
  });
});

describe('UsersService file ETags', () => {
  it('stores the ETag of the attached photo', async () => {
    const { service, storage, sentData } = setup({ verificationStatus: 'NONE' });
    await service.updateMe(USER_ID, { photoKey: PHOTO });
    expect(storage.assertImageUploaded).toHaveBeenCalledWith(PHOTO);
    expect(sentData()).toMatchObject({ photoKey: PHOTO, photoEtag: '"new-etag"' });
  });

  it('stores the ETags of the ID image and the selfie on submit', async () => {
    const { service, storage, sentWrite } = setup({ verificationStatus: 'NONE', selfiePose: 'THUMBS_UP' });
    const idImageKey = `ids/${USER_ID}/44444444-4444-4444-8444-444444444444.jpg`;
    const selfieKey = `selfies/${USER_ID}/55555555-5555-4555-8555-555555555555.jpg`;
    storage.assertImageUploaded.mockResolvedValueOnce('"id-etag"').mockResolvedValueOnce('"selfie-etag"');
    await service.submitIdVerification(USER_ID, { idType: 'PASSPORT', idLast4: '1234', idImageKey, selfieKey });
    expect(sentWrite().data).toMatchObject({ idImageKey, idImageEtag: '"id-etag"', selfieKey, selfieEtag: '"selfie-etag"', verificationStatus: 'PENDING' });
  });

  it('passes the stored ETag when building the photo view link', async () => {
    const { service, storage } = setup();
    await service.getMe(USER_ID);
    expect(storage.createViewUrl).toHaveBeenCalledWith(OLD_PHOTO, '"old"');
  });
});

describe('UsersService.findOrCreateByPhone (consent and phone hash)', () => {
  const PHONE = '+919876543210';

  it('creates a new user with termsAcceptedAt and the keyed phone hash when the terms were accepted', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.findOrCreateByPhone(PHONE, true)).resolves.toMatchObject({ isNewUser: true });

    expect(prisma.user.create.mock.calls[0][0].data).toEqual({ phone: PHONE, phoneHash: phoneHashOf(PHONE), termsAcceptedAt: expect.any(Date) });
  });

  it.each([[undefined], [false]])('answers 400 with code TERMS_REQUIRED for a new user who did not accept the terms (%s)', async (accepted) => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue(null);

    const error = await service.findOrCreateByPhone(PHONE, accepted).catch((e) => e);

    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toEqual({ statusCode: 400, message: 'Accept the terms to continue', error: 'Bad Request', code: 'TERMS_REQUIRED' });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('lets an existing user in without the terms flag, and fills in a missing phone hash on the way', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: USER_ID, phone: PHONE, phoneHash: null });

    await expect(service.findOrCreateByPhone(PHONE)).resolves.toMatchObject({ isNewUser: false });

    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.user.update.mock.calls[0][0]).toEqual({ where: { id: USER_ID }, data: { phoneHash: phoneHashOf(PHONE) } });
  });

  it('writes nothing for an existing user whose hash is already stored', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: USER_ID, phone: PHONE, phoneHash: phoneHashOf(PHONE) });

    await service.findOrCreateByPhone(PHONE);

    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('tells whether a phone already has an account', async () => {
    const { service, prisma } = setup();
    prisma.user.findUnique.mockResolvedValueOnce({ id: USER_ID }).mockResolvedValueOnce(null);

    await expect(service.isRegistered(PHONE)).resolves.toBe(true);
    await expect(service.isRegistered(PHONE)).resolves.toBe(false);
  });
});

describe('UsersService.assertCanCreateAccount (3 accounts per number in 90 days)', () => {
  const PHONE = '+919876543210';

  it('counts accounts on this phone hash, deleted ones included, created in the last 90 days', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(2);
    // A fixed clock, so the expected cutoff cannot drift a millisecond from the one the service computed.
    jest.useFakeTimers({ now: new Date('2027-06-01T00:00:00Z') });

    await expect(service.assertCanCreateAccount(PHONE)).resolves.toBeUndefined();
    jest.useRealTimers();

    expect(prisma.user.count).toHaveBeenCalledWith({ where: { phoneHash: phoneHashOf(PHONE), createdAt: { gte: new Date('2027-03-03T00:00:00Z') } } });
  });

  it('refuses the 4th account with a generic 403 and the code ACCOUNT_LIMIT', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(3);

    const error = await service.assertCanCreateAccount(PHONE).then(() => null, (e: { getStatus(): number; getResponse(): unknown }) => e);
    if (!error) throw new Error('expected a refusal');

    expect(error.getStatus()).toBe(403);
    expect(error.getResponse()).toMatchObject({ message: 'We could not create an account for this number. Please contact support.', code: 'ACCOUNT_LIMIT' });
    expect(JSON.stringify(error.getResponse())).not.toContain('9876');
  });

  it('lets the number sign up again once the older accounts are past the window (the count only sees the last 90 days)', async () => {
    const { service, prisma } = setup();
    prisma.user.count.mockResolvedValue(0);
    jest.useFakeTimers({ now: new Date('2027-06-01T00:00:00Z') });

    await service.assertCanCreateAccount(PHONE);
    jest.useRealTimers();

    expect(prisma.user.count.mock.calls[0][0].where.createdAt.gte).toEqual(new Date('2027-03-03T00:00:00Z'));
  });
});

describe('UsersService.deleteAccount', () => {
  const PHONE = '+919876543210';

  function setupDeletion(userOverrides = {}) {
    const { service, prisma, storage, realtime } = setup({ phone: PHONE, phoneHash: null, ...userOverrides });
    const cancelled = [{ id: 'r1', fromUserId: USER_ID, toUserId: 'other' }];
    const tx = {
      user: { update: jest.fn().mockResolvedValue({}), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      trip: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      request: { updateManyAndReturn: jest.fn().mockResolvedValue(cancelled) },
      message: { updateMany: jest.fn().mockResolvedValue({ count: 3 }) },
      groupMessage: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      planItem: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      albumPhoto: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      expense: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      tripMember: { updateManyAndReturn: jest.fn().mockResolvedValue([]) },
      notification: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
      pushSubscription: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      swipe: { deleteMany: jest.fn().mockResolvedValue({ count: 4 }) },
      review: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      otpCode: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
      locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    prisma.$transaction.mockImplementation((work: (t: typeof tx) => unknown) => work(tx));
    return { service, prisma, storage, realtime, tx, cancelled };
  }

  it('blanks the comment of every review written by or about the user, and keeps the stars', async () => {
    const { service, tx } = setupDeletion();

    await service.deleteAccount(USER_ID);

    expect(tx.review.updateMany).toHaveBeenCalledWith({
      where: { OR: [{ reviewerId: USER_ID }, { revieweeId: USER_ID }] },
      data: { comment: null },
    });
  });

  it('wipes every personal field, frees the phone but keeps its keyed hash, and ends sessions, trips and requests', async () => {
    const { service, tx } = setupDeletion();

    await service.deleteAccount(USER_ID);

    expect(tx.user.update.mock.calls[0][0]).toEqual({
      where: { id: USER_ID },
      data: {
        deletedAt: expect.any(Date),
        deletedIdFingerprint: null, // no ID details to scramble
        phone: null,
        phoneHash: phoneHashOf(PHONE), // so a ban placed after the deletion still reaches this number
        name: null,
        bio: null,
        dob: null,
        gender: null,
        homeCityId: null,
        languages: [],
        travelStyle: null,
        sleepHabit: null,
        smoking: null,
        drinking: null,
        interests: [],
        instagram: null,
        prompts: [],
        photoKey: null,
        photoEtag: null,
        idImageKey: null,
        idImageEtag: null,
        selfieKey: null,
        selfieEtag: null,
        selfiePose: null,
        idNumberMasked: null,
        idType: null,
        idSubmittedAt: null,
        rejectionReason: null,
        verificationStatus: 'NONE',
      },
    });
    // The fingerprint of a banned ID survives the deletion on purpose.
    expect(tx.user.update.mock.calls[0][0].data).not.toHaveProperty('bannedIdFingerprint');
    expect(tx.refreshToken.updateMany.mock.calls[0][0]).toMatchObject({ where: { userId: USER_ID, revokedAt: null } });
    expect(tx.trip.updateMany.mock.calls[0][0]).toEqual({ where: { ownerId: USER_ID, status: 'OPEN' }, data: { status: 'CLOSED' } });
    expect(tx.request.updateManyAndReturn.mock.calls[0][0]).toEqual({
      where: { status: 'ACCEPTED', OR: [{ fromUserId: USER_ID }, { toUserId: USER_ID }] },
      data: { status: 'CANCELLED' },
      select: { id: true, fromUserId: true, toUserId: true },
    });
  });

  it('keeps a fingerprint of the ID details before wiping them, and none when there are none', async () => {
    const withId = setupDeletion({ idType: 'PASSPORT', idNumberMasked: 'XXXX-XXXX-1234' });
    await withId.service.deleteAccount(USER_ID);
    const expected = createHmac('sha256', PHONE_SECRET).update('PASSPORT|XXXX-XXXX-1234|1995-04-10').digest('hex');
    expect(withId.tx.user.update.mock.calls[0][0].data).toMatchObject({ deletedIdFingerprint: expected, idType: null, idNumberMasked: null, dob: null });

    const without = setupDeletion();
    await without.service.deleteAccount(USER_ID);
    expect(without.tx.user.update.mock.calls[0][0].data.deletedIdFingerprint).toBeNull();
  });

  it('erases kept fingerprints of accounts deleted more than 90 days ago, in the same transaction', async () => {
    const { service, tx } = setupDeletion();
    const before = Date.now();

    await service.deleteAccount(USER_ID);

    const args = tx.user.updateMany.mock.calls[0][0];
    expect(args.where).toEqual({ deletedAt: { lt: expect.any(Date) }, deletedIdFingerprint: { not: null } });
    expect(args.data).toEqual({ deletedIdFingerprint: null });
    expect(args.where.deletedAt.lt.getTime()).toBeGreaterThanOrEqual(before - 90 * 86_400_000);
    expect(args.where.deletedAt.lt.getTime()).toBeLessThanOrEqual(Date.now() - 90 * 86_400_000);
  });

  it('keeps a hash that is already stored', async () => {
    const { service, tx } = setupDeletion({ phoneHash: 'stored-hash' });
    await service.deleteAccount(USER_ID);
    expect(tx.user.update.mock.calls[0][0].data.phoneHash).toBe('stored-hash');
  });

  it('blanks the free text the user wrote, deletes their notifications, swipes and sign-in codes, and keeps reports', async () => {
    const { service, tx } = setupDeletion();

    await service.deleteAccount(USER_ID);

    expect(tx.message.updateMany.mock.calls[0][0]).toEqual({ where: { senderId: USER_ID }, data: { body: '', deletedAt: expect.any(Date) } });
    expect(tx.trip.updateMany.mock.calls[1][0]).toEqual({ where: { ownerId: USER_ID }, data: { note: null, trainNumber: null, trainName: null, trainDate: null, trainCoach: null } });
    expect(tx.notification.deleteMany.mock.calls[0][0]).toEqual({ where: { userId: USER_ID } });
    expect(tx.pushSubscription.deleteMany.mock.calls[0][0]).toEqual({ where: { userId: USER_ID } });
    expect(tx.otpCode.deleteMany.mock.calls[0][0]).toEqual({ where: { phone: PHONE } });
    // Every like and pass made by the user or aimed at one of their trips.
    expect(tx.swipe.deleteMany.mock.calls[0][0]).toEqual({ where: { OR: [{ trip: { ownerId: USER_ID } }, { targetTrip: { ownerId: USER_ID } }] } });
  });

  it('ends live location in the deletion transaction: their own shares, shares on their matches, and shares in the groups they host', async () => {
    const { service, tx } = setupDeletion();

    await service.deleteAccount(USER_ID);

    const ids = { in: [USER_ID] };
    expect(tx.locationShare.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ ownerId: ids }, { audience: 'MATCH', request: { OR: [{ fromUserId: ids }, { toUserId: ids }] } }, { audience: 'GROUP', trip: { ownerId: ids } }],
    });
  });

  it('after the commit: deletes the stored files, tells the other sides, and disconnects the sockets', async () => {
    const { service, storage, prisma, realtime, cancelled } = setupDeletion();
    const order: string[] = [];
    prisma.$transaction.mockImplementation(async () => {
      order.push('commit');
      return { cancelled, groups: [], ended: [] };
    });
    storage.deleteUserFiles.mockImplementation(async () => void order.push('files'));
    realtime.emitCancelled.mockImplementation(() => void order.push('emit'));
    realtime.disconnectUser.mockImplementation(() => void order.push('disconnect'));

    await service.deleteAccount(USER_ID);

    expect(order).toEqual(['commit', 'files', 'emit', 'disconnect']);
    expect(storage.deleteUserFiles).toHaveBeenCalledWith(USER_ID);
    expect(realtime.disconnectUser).toHaveBeenCalledWith(USER_ID);
  });

  describe('group trips', () => {
    it('leaves every group the person is in or has asked to join: MEMBER and PENDING rows become LEFT, in the same transaction', async () => {
      const { service, tx } = setupDeletion();

      await service.deleteAccount(USER_ID);

      expect(tx.tripMember.updateManyAndReturn.mock.calls[0][0]).toEqual({
        where: { userId: { in: [USER_ID] }, status: { in: ['MEMBER', 'PENDING'] } },
        data: { status: 'LEFT' },
        select: { tripId: true, userId: true },
      });
    });

    it('blanks every group message the person wrote, like 1:1 messages', async () => {
      const { service, tx } = setupDeletion();

      await service.deleteAccount(USER_ID);

      expect(tx.groupMessage.updateMany).toHaveBeenCalledWith({ where: { senderId: USER_ID }, data: { body: '', deletedAt: expect.any(Date) } });
    });

    it('deletes the plan rows whose words the person last wrote', async () => {
      const { service, tx } = setupDeletion();

      await service.deleteAccount(USER_ID);

      expect(tx.planItem.deleteMany).toHaveBeenCalledWith({ where: { authorId: USER_ID } });
    });

    it('deletes the album photos the person added', async () => {
      const { service, tx } = setupDeletion();

      await service.deleteAccount(USER_ID);

      expect(tx.albumPhoto.deleteMany).toHaveBeenCalledWith({ where: { uploaderId: USER_ID } });
    });

    it('blanks the description of the expenses they paid and keeps the rows', async () => {
      const { service, tx } = setupDeletion();

      await service.deleteAccount(USER_ID);

      expect(tx.expense.updateMany).toHaveBeenCalledWith({ where: { payerId: USER_ID }, data: { description: '' } });
    });

    it('ends the groups they host: pending requests there are declined (the open trips are already closed by the existing line)', async () => {
      const { service, tx } = setupDeletion();

      await service.deleteAccount(USER_ID);

      expect(tx.tripMember.updateManyAndReturn.mock.calls[1][0]).toEqual({
        where: { status: 'PENDING', trip: { isGroup: true, ownerId: { in: [USER_ID] } } },
        data: { status: 'DECLINED' },
        select: { tripId: true, userId: true },
      });
      expect(tx.trip.updateMany.mock.calls[0][0]).toEqual({ where: { ownerId: USER_ID, status: 'OPEN' }, data: { status: 'CLOSED' } });
    });

    it('after the commit, tells the other members of every affected group', async () => {
      const { service, tx, prisma, realtime } = setupDeletion();
      tx.tripMember.updateManyAndReturn.mockResolvedValueOnce([{ tripId: 'g1', userId: USER_ID }]).mockResolvedValue([]);
      prisma.tripMember.findMany.mockResolvedValue([{ tripId: 'g1', userId: 'host' }, { tripId: 'g1', userId: 'm2' }]);

      await service.deleteAccount(USER_ID);

      expect(realtime.emit).toHaveBeenCalledWith(['host', 'm2', USER_ID], 'group-updated', { tripId: 'g1' });
    });
  });

  it('passes the cancelled requests to the realtime emitter', async () => {
    const { service, realtime, cancelled } = setupDeletion();
    await service.deleteAccount(USER_ID);
    expect(realtime.emitCancelled).toHaveBeenCalledWith(cancelled);
  });
});
