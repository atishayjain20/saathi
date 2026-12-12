import { UpdateMeDto } from './dto';
import { UsersService } from './users.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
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
    ...userOverrides,
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      update: jest.fn().mockResolvedValue(user),
    },
    city: { findUnique: jest.fn().mockResolvedValue({ id: 1 }) },
  };
  const storage = {
    assertImageUploaded: jest.fn().mockResolvedValue('"new-etag"'),
    createViewUrl: jest.fn().mockResolvedValue(null),
  };
  const service = new UsersService(prisma as never, storage as never);
  const sentData = () => prisma.user.update.mock.calls[0][0].data;
  return { service, prisma, storage, sentData };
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
    const { service, sentData } = setup({ verificationStatus: 'APPROVED' });
    await service.updateMe(USER_ID, { bio: 'new bio', languages: ['Hindi'], homeCityId: 1, name: 'Asha Rao', dob: '1995-04-10', gender: 'FEMALE' as const, photoKey: OLD_PHOTO });
    expect(sentData().verificationStatus).toBeUndefined();
  });
});

describe('UsersService file ETags', () => {
  it('stores the ETag of the attached photo', async () => {
    const { service, storage, sentData } = setup({ verificationStatus: 'NONE' });
    await service.updateMe(USER_ID, { photoKey: PHOTO });
    expect(storage.assertImageUploaded).toHaveBeenCalledWith(PHOTO);
    expect(sentData()).toMatchObject({ photoKey: PHOTO, photoEtag: '"new-etag"' });
  });

  it('stores the ETag of the ID image on submit', async () => {
    const { service, sentData } = setup({ verificationStatus: 'NONE' });
    const idImageKey = `ids/${USER_ID}/44444444-4444-4444-8444-444444444444.jpg`;
    await service.submitIdVerification(USER_ID, { idType: 'PASSPORT', idLast4: '1234', idImageKey });
    expect(sentData()).toMatchObject({ idImageKey, idImageEtag: '"new-etag"', verificationStatus: 'PENDING' });
  });

  it('passes the stored ETag when building the photo view link', async () => {
    const { service, storage } = setup();
    await service.getMe(USER_ID);
    expect(storage.createViewUrl).toHaveBeenCalledWith(OLD_PHOTO, '"old"');
  });
});
