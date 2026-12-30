import { createHmac } from 'node:crypto';
import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AdminService } from './admin.service';

const ADMIN_ID = 'admin-1';
const USER_ID = 'user-1';
const SECRET = 'phone-secret-phone-secret-phone-secret';
// HMAC-SHA256 of "idType|masked number|dob" with the phone-hash secret.
const fingerprint = (idType: string, masked: string, dob: string) => createHmac('sha256', SECRET).update(`${idType}|${masked}|${dob}`).digest('hex');
const USER_FINGERPRINT = fingerprint('PASSPORT', 'XXXX-XXXX-1234', '1995-04-10');

const userRow = (overrides = {}) => ({
  id: USER_ID,
  phone: '+919876543210',
  role: 'USER',
  name: 'Asha Rao',
  dob: new Date('1995-04-10T00:00:00Z'),
  gender: 'FEMALE',
  homeCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
  photoKey: 'photos/u/x.jpg',
  photoEtag: '"p"',
  verificationStatus: 'PENDING',
  idType: 'PASSPORT',
  idNumberMasked: 'XXXX-XXXX-1234',
  idImageKey: 'ids/u/y.jpg',
  idImageEtag: '"i"',
  selfieKey: null,
  selfieEtag: null,
  selfiePose: null,
  idSubmittedAt: new Date('2026-12-10T08:00:00Z'),
  updatedAt: new Date('2026-12-11T09:30:00.123Z'),
  phoneHash: 'hash-1',
  bannedAt: null,
  banReason: null,
  ...overrides,
});

function setup(user: object | null = userRow()) {
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue(user),
      findMany: jest.fn().mockResolvedValue(user ? [user] : []),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    bannedPhone: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
    auditLog: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({ id: 'view-1' }),
    },
    report: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    review: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    trip: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    tripMember: { updateManyAndReturn: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
    locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: typeof prisma) => unknown) => work(prisma));
  const storage = {
    createViewUrl: jest.fn().mockResolvedValue('https://photo'),
    createAdminViewUrl: jest.fn((key: string) => Promise.resolve(key.startsWith('selfies/') ? 'https://selfie' : 'https://id-image')),
    assertImageUnchanged: jest.fn().mockResolvedValue(undefined),
  };
  const realtime = { disconnectUser: jest.fn(), emit: jest.fn() };
  const config = { getOrThrow: () => SECRET };
  const push = { notify: jest.fn() };
  return { prisma, storage, realtime, push, service: new AdminService(prisma as never, storage as never, realtime as never, config as never, push as never) };
}

const audit = (prisma: ReturnType<typeof setup>['prisma']) => prisma.auditLog.create.mock.calls.map((c) => c[0].data);

describe('AdminService.listVerifications', () => {
  it('lists the oldest submissions first, 50 at most, in the agreed shape', async () => {
    const { service, prisma } = setup();

    const items = await service.listVerifications(ADMIN_ID, 'PENDING');

    const args = prisma.user.findMany.mock.calls[0][0];
    expect(args.where).toEqual({ verificationStatus: 'PENDING', id: { not: ADMIN_ID } }); // never the admin's own ID
    expect(args.orderBy).toEqual({ idSubmittedAt: 'asc' });
    expect(args.take).toBe(50);
    expect(items).toEqual([
      {
        userId: USER_ID,
        name: 'Asha Rao',
        dob: '1995-04-10',
        age: expect.any(Number),
        gender: 'FEMALE',
        homeCity: { id: 1, name: 'Jaipur', state: 'Rajasthan' },
        photoUrl: 'https://photo',
        idType: 'PASSPORT',
        idNumberMasked: 'XXXX-XXXX-1234',
        submittedAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-11T09:30:00.123Z',
        selfie: null, // sent before selfies were required
        duplicates: { sameIdAccounts: [], earlierAccountsOnNumber: 0, earlierReports: 0, matchesBannedId: false },
      },
    ]);
    expect(JSON.stringify(items)).not.toMatch(/phone|idImage|Fingerprint/);
  });

  describe('duplicate warnings', () => {
    type Prisma = ReturnType<typeof setup>['prisma'];
    // One findMany answers four different questions; tell them apart by the filter they use.
    const answer = (prisma: Prisma, rows: { sameId?: object[]; earlier?: object[]; banned?: object[] }) =>
      prisma.user.findMany.mockImplementation(({ where }) => {
        if (where.verificationStatus) return Promise.resolve([userRow()]);
        if (where.phoneHash) return Promise.resolve(rows.earlier ?? []);
        if (where.bannedIdFingerprint) return Promise.resolve(rows.banned ?? []);
        return Promise.resolve(rows.sameId ?? []);
      });
    const sameIdRow = (id: string, overrides = {}) => ({
      id,
      name: `Name ${id}`,
      verificationStatus: 'APPROVED',
      bannedAt: null,
      idType: 'PASSPORT',
      idNumberMasked: 'XXXX-XXXX-1234',
      dob: new Date('1995-04-10T00:00:00Z'),
      ...overrides,
    });
    const listed = async (rows: Parameters<typeof answer>[1]) => {
      const { service, prisma } = setup();
      answer(prisma, rows);
      const [item] = await service.listVerifications(ADMIN_ID, 'PENDING');
      return { item, prisma };
    };

    it('lists other live accounts with the same ID type, last 4 and date of birth, banned ones too, and never the user itself', async () => {
      const { item, prisma } = await listed({
        sameId: [
          sameIdRow(USER_ID), // itself
          sameIdRow('twin', { verificationStatus: 'PENDING', bannedAt: new Date() }),
          sameIdRow('other-dob', { dob: new Date('1990-01-01T00:00:00Z') }),
          sameIdRow('other-type', { idType: 'AADHAAR' }),
          sameIdRow('other-last4', { idNumberMasked: 'XXXX-XXXX-9999' }),
        ],
      });

      expect(item.duplicates.sameIdAccounts).toEqual([{ userId: 'twin', name: 'Name twin', verificationStatus: 'PENDING', banned: true }]);
      const lookup = prisma.user.findMany.mock.calls.map((c) => c[0]).find((args) => args.where.OR);
      expect(lookup.where).toEqual({ deletedAt: null, OR: [{ idType: 'PASSPORT', idNumberMasked: 'XXXX-XXXX-1234', dob: new Date('1995-04-10T00:00:00Z') }] });
    });

    it('counts deleted accounts that used this phone hash, and the reports against them', async () => {
      const { item, prisma } = await listed({
        earlier: [
          { id: 'gone-1', phoneHash: 'hash-1', _count: { reportsReceived: 2 } },
          { id: 'gone-2', phoneHash: 'hash-1', _count: { reportsReceived: 1 } },
          { id: 'gone-3', phoneHash: 'hash-2', _count: { reportsReceived: 9 } }, // another number
        ],
      });

      expect(item.duplicates).toMatchObject({ earlierAccountsOnNumber: 2, earlierReports: 3 });
      const lookup = prisma.user.findMany.mock.calls.map((c) => c[0]).find((args) => args.where.phoneHash);
      expect(lookup.where).toEqual({ phoneHash: { in: ['hash-1'] }, deletedAt: { not: null } });
    });

    it("flags an ID that matches the fingerprint of another banned account, but not the user's own", async () => {
      const own = await listed({ banned: [{ id: USER_ID, bannedIdFingerprint: USER_FINGERPRINT }] });
      expect(own.item.duplicates.matchesBannedId).toBe(false);

      const other = await listed({ banned: [{ id: 'banned-gone', bannedIdFingerprint: USER_FINGERPRINT }] });
      expect(other.item.duplicates.matchesBannedId).toBe(true);
      const lookup = other.prisma.user.findMany.mock.calls.map((c) => c[0]).find((args) => args.where.bannedIdFingerprint);
      expect(lookup.where).toEqual({ bannedIdFingerprint: { in: [USER_FINGERPRINT] } });
    });

    it('asks nothing extra when the user has no ID details and no phone hash', async () => {
      const { service, prisma } = setup(userRow({ idType: null, idNumberMasked: null, phoneHash: null }));
      const [item] = await service.listVerifications(ADMIN_ID, 'PENDING');

      expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
      expect(item.duplicates).toEqual({ sameIdAccounts: [], earlierAccountsOnNumber: 0, earlierReports: 0, matchesBannedId: false });
    });
  });
});

describe('AdminService.listVerifications selfie', () => {
  it('shows the pose the user was asked for and its text when a selfie is attached', async () => {
    const { service } = setup(userRow({ selfieKey: 'selfies/u/z.jpg', selfieEtag: '"s"', selfiePose: 'THUMBS_UP' }));
    const [item] = await service.listVerifications(ADMIN_ID, 'PENDING');
    expect(item.selfie).toEqual({ pose: 'THUMBS_UP', poseText: 'Give a thumbs up beside your face' });
  });

  it('shows a pose key that is no longer in the list as itself', async () => {
    const { service } = setup(userRow({ selfieKey: 'selfies/u/z.jpg', selfieEtag: '"s"', selfiePose: 'OLD_POSE' }));
    const [item] = await service.listVerifications(ADMIN_ID, 'PENDING');
    expect(item.selfie).toEqual({ pose: 'OLD_POSE', poseText: 'OLD_POSE' });
  });

  it('has no selfie entry for a user without a selfie, even when a pose was issued', async () => {
    const { service } = setup(userRow({ selfiePose: 'THUMBS_UP' }));
    const [item] = await service.listVerifications(ADMIN_ID, 'PENDING');
    expect(item.selfie).toBeNull();
  });
});

describe('AdminService.idImageUrl', () => {
  it('returns a 60-second link and writes an audit entry', async () => {
    const { service, prisma, storage } = setup();

    await expect(service.idImageUrl(ADMIN_ID, USER_ID)).resolves.toEqual({ url: 'https://id-image', selfieUrl: null });

    expect(storage.createAdminViewUrl).toHaveBeenCalledWith('ids/u/y.jpg', '"i"');
    expect(audit(prisma)).toEqual([
      expect.objectContaining({ adminId: ADMIN_ID, action: 'ID_IMAGE_VIEWED', targetUserId: USER_ID, details: { idImageKey: 'ids/u/y.jpg', selfieKey: null } }),
    ]);
  });

  it('also returns a 60-second selfie link, and records the selfie key in the same audit entry', async () => {
    const { service, prisma, storage } = setup(userRow({ selfieKey: 'selfies/u/z.jpg', selfieEtag: '"s"', selfiePose: 'THUMBS_UP' }));

    await expect(service.idImageUrl(ADMIN_ID, USER_ID)).resolves.toEqual({ url: 'https://id-image', selfieUrl: 'https://selfie' });

    expect(storage.createAdminViewUrl).toHaveBeenCalledWith('selfies/u/z.jpg', '"s"');
    expect(audit(prisma)).toEqual([
      expect.objectContaining({ action: 'ID_IMAGE_VIEWED', details: { idImageKey: 'ids/u/y.jpg', selfieKey: 'selfies/u/z.jpg' } }),
    ]);
  });

  it('answers 409 and audits nothing when only the selfie file was swapped', async () => {
    const { service, prisma, storage } = setup(userRow({ selfieKey: 'selfies/u/z.jpg', selfieEtag: '"s"', selfiePose: 'THUMBS_UP' }));
    storage.createAdminViewUrl.mockImplementation((key: string) =>
      key.startsWith('selfies/') ? Promise.reject(new ConflictException('Image changed, ask user to re-upload')) : Promise.resolve('https://id-image'),
    );

    await expect(service.idImageUrl(ADMIN_ID, USER_ID)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('writes no audit entry and passes the 409 through when the image changed', async () => {
    const { service, prisma, storage } = setup();
    storage.createAdminViewUrl.mockRejectedValue(new ConflictException('Image changed, ask user to re-upload'));

    await expect(service.idImageUrl(ADMIN_ID, USER_ID)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user or a user without an ID image', async () => {
    await expect(setup(null).service.idImageUrl(ADMIN_ID, USER_ID)).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup(userRow({ idImageKey: null })).service.idImageUrl(ADMIN_ID, USER_ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.approve and reject', () => {
  const seen = '2026-12-11T09:30:00.123Z';

  it('approves with a conditional write tied to what the admin saw, and audits it', async () => {
    const { service, prisma, storage } = setup();

    await service.approve(ADMIN_ID, USER_ID, seen);

    expect(storage.assertImageUnchanged).toHaveBeenCalledTimes(1); // an ID sent before selfies has no selfie to check
    expect(storage.assertImageUnchanged).toHaveBeenCalledWith('ids/u/y.jpg', '"i"');
    expect(prisma.user.updateMany.mock.calls[0][0]).toEqual({
      where: { id: USER_ID, verificationStatus: 'PENDING', updatedAt: new Date(seen) },
      data: { verificationStatus: 'APPROVED', rejectionReason: null },
    });
    expect(audit(prisma)[0]).toMatchObject({ action: 'ID_APPROVED', targetUserId: USER_ID, adminId: ADMIN_ID });
  });

  it('approving pushes the user (and nobody else) a fixed text with no personal details', async () => {
    const { service, push } = setup();
    await service.approve(ADMIN_ID, USER_ID, seen);
    expect(push.notify).toHaveBeenCalledWith([USER_ID], {
      title: 'Your ID is verified',
      body: "You can now like travellers' trips.",
      url: 'search',
      tag: 'verification',
    });
  });

  it('rejecting pushes the user a fixed text that does not contain the reason', async () => {
    const { service, push } = setup();
    await service.reject(ADMIN_ID, USER_ID, 'Photo is blurry and unreadable', seen);
    expect(push.notify).toHaveBeenCalledWith([USER_ID], {
      title: 'Your ID needs another look',
      body: 'Open Saathi to see why and try again.',
      url: 'verify',
      tag: 'verification',
    });
    expect(JSON.stringify(push.notify.mock.calls)).not.toContain('blurry');
  });

  it('no push when the decision loses the race (409)', async () => {
    const { service, prisma, push } = setup();
    prisma.user.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.approve(ADMIN_ID, USER_ID, seen)).rejects.toMatchObject({ status: 409 });
    await expect(service.reject(ADMIN_ID, USER_ID, 'No', seen)).rejects.toMatchObject({ status: 409 });
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('writes what looked like a duplicate into the approval log entry, and nothing extra when there is none', async () => {
    const { service, prisma } = setup();
    await service.approve(ADMIN_ID, USER_ID, seen);
    expect(audit(prisma)[0].details).toBeUndefined();

    const dup = setup();
    const twin = { id: 'twin', name: 'T', verificationStatus: 'APPROVED', bannedAt: null, idType: 'PASSPORT', idNumberMasked: 'XXXX-XXXX-1234', dob: new Date('1995-04-10T00:00:00Z') };
    dup.prisma.user.findMany.mockImplementation(({ where }) =>
      Promise.resolve(where.deletedAt === null ? [twin] : where.bannedIdFingerprint ? [{ id: 'b', bannedIdFingerprint: USER_FINGERPRINT }] : []),
    );
    await dup.service.approve(ADMIN_ID, USER_ID, seen);
    expect(audit(dup.prisma)[0]).toMatchObject({ action: 'ID_APPROVED', details: { sameIdAs: ['twin'], matchesBannedId: true } });
  });

  it('requires this admin to have viewed the ID since the profile last changed', async () => {
    const { service, prisma } = setup();
    prisma.auditLog.findFirst.mockResolvedValue(null);

    await expect(service.approve(ADMIN_ID, USER_ID, seen)).rejects.toMatchObject({ status: 409, message: 'View the ID before approving' });

    expect(prisma.auditLog.findFirst.mock.calls[0][0].where).toEqual({
      adminId: ADMIN_ID,
      targetUserId: USER_ID,
      action: 'ID_IMAGE_VIEWED',
      createdAt: { gte: new Date('2026-12-11T09:30:00.123Z') }, // the user's updatedAt, not idSubmittedAt
    });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('answers 409 and writes nothing when the stored ID image changed since the admin looked', async () => {
    const { service, prisma, storage } = setup();
    storage.assertImageUnchanged.mockRejectedValue(new ConflictException('Image changed, ask user to re-upload'));

    await expect(service.approve(ADMIN_ID, USER_ID, seen)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  describe('with a selfie', () => {
    const withSelfie = () => userRow({ selfieKey: 'selfies/u/z.jpg', selfieEtag: '"s"', selfiePose: 'THUMBS_UP' });

    it('checks the selfie file against its stored ETag as well as the ID image', async () => {
      const { service, storage } = setup(withSelfie());
      await service.approve(ADMIN_ID, USER_ID, seen);
      expect(storage.assertImageUnchanged).toHaveBeenCalledWith('ids/u/y.jpg', '"i"');
      expect(storage.assertImageUnchanged).toHaveBeenCalledWith('selfies/u/z.jpg', '"s"');
    });

    it('answers 409 and writes nothing when the selfie was swapped after submit', async () => {
      const { service, prisma, storage, push } = setup(withSelfie());
      storage.assertImageUnchanged.mockImplementation((key: string) =>
        key.startsWith('selfies/') ? Promise.reject(new ConflictException('Image changed, ask user to re-upload')) : Promise.resolve(undefined),
      );

      await expect(service.approve(ADMIN_ID, USER_ID, seen)).rejects.toMatchObject({ status: 409 });
      expect(prisma.user.updateMany).not.toHaveBeenCalled();
      expect(prisma.auditLog.create).not.toHaveBeenCalled();
      expect(push.notify).not.toHaveBeenCalled();
    });

    it('keeps the selfie and the pose when approving or rejecting: it stays while the account is active', async () => {
      const approved = setup(withSelfie());
      await approved.service.approve(ADMIN_ID, USER_ID, seen);
      expect(approved.prisma.user.updateMany.mock.calls[0][0].data).toEqual({ verificationStatus: 'APPROVED', rejectionReason: null });

      const rejected = setup(withSelfie());
      await rejected.service.reject(ADMIN_ID, USER_ID, 'blurry', seen);
      expect(rejected.prisma.user.updateMany.mock.calls[0][0].data).toEqual({ verificationStatus: 'REJECTED', rejectionReason: 'blurry' });
    });
  });

  it('answers 409 "Profile changed" and audits nothing when the user changed after the admin loaded the queue', async () => {
    const { service, prisma } = setup();
    prisma.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.approve(ADMIN_ID, USER_ID, seen)).rejects.toMatchObject({
      status: 409,
      message: 'Profile changed, reload and check again',
    });
    await expect(service.reject(ADMIN_ID, USER_ID, 'blurry', seen)).rejects.toMatchObject({ status: 409 });
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('rejects with a reason using the same conditional write, and audits it', async () => {
    const { service, prisma } = setup();

    await service.reject(ADMIN_ID, USER_ID, 'ID photo is blurry', seen);

    expect(prisma.user.updateMany.mock.calls[0][0]).toEqual({
      where: { id: USER_ID, verificationStatus: 'PENDING', updatedAt: new Date(seen) },
      data: { verificationStatus: 'REJECTED', rejectionReason: 'ID photo is blurry' },
    });
    expect(audit(prisma)[0]).toMatchObject({ action: 'ID_REJECTED', details: { reason: 'ID photo is blurry' } });
  });

  it('answers 403 when an admin approves or rejects their own ID', async () => {
    const { service, prisma } = setup(userRow({ id: ADMIN_ID }));
    await expect(service.approve(ADMIN_ID, ADMIN_ID, seen)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reject(ADMIN_ID, ADMIN_ID, 'because', seen)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it.each(['NONE', 'APPROVED', 'REJECTED'])('answers 409 when the status is %s, and changes nothing', async (status) => {
    const { service, prisma } = setup(userRow({ verificationStatus: status }));
    await expect(service.approve(ADMIN_ID, USER_ID, seen)).rejects.toBeInstanceOf(ConflictException);
    await expect(service.reject(ADMIN_ID, USER_ID, 'because', seen)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown user', async () => {
    await expect(setup(null).service.approve(ADMIN_ID, USER_ID, seen)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.ban and unban', () => {
  it('bans: marks the user, blocks the phone, revokes every refresh token, and audits', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([]);

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.user.update.mock.calls[0][0]).toMatchObject({
      where: { id: USER_ID },
      data: { bannedAt: expect.any(Date), banReason: 'Harassment' },
    });
    expect(prisma.bannedPhone.findFirst.mock.calls[0][0].where).toEqual({ OR: [{ phone: '+919876543210' }, { phoneHash: 'hash-1' }] });
    expect(prisma.bannedPhone.create.mock.calls[0][0].data).toEqual({ phone: '+919876543210', phoneHash: 'hash-1', reason: 'Harassment' });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(audit(prisma)[0]).toMatchObject({ action: 'USER_BANNED', targetUserId: USER_ID, details: { reason: 'Harassment' } });
  });

  it('stores a fingerprint of the ID type, last 4 and date of birth on the banned user', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([]);

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    expect(prisma.user.update.mock.calls[0][0].data).toEqual({ bannedAt: expect.any(Date), banReason: 'Harassment', bannedIdFingerprint: USER_FINGERPRINT });
  });

  it('stores no fingerprint when the user has no ID details', async () => {
    const { service, prisma } = setup(userRow({ idType: null, idNumberMasked: null, dob: null }));
    prisma.user.findMany.mockResolvedValue([]);

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    expect(prisma.user.update.mock.calls[0][0].data).not.toHaveProperty('bannedIdFingerprint');
  });

  it('gives each account banned along with it its own fingerprint', async () => {
    const { service, prisma } = setup();
    const sibling = { id: 'sibling-1', idType: 'AADHAAR', idNumberMasked: 'XXXX-XXXX-5678', dob: new Date('1990-02-03T00:00:00Z') };
    prisma.user.findMany.mockResolvedValue([sibling, { id: 'sibling-2', idType: null, idNumberMasked: null, dob: null }]);

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    const updates = prisma.user.update.mock.calls.map((c) => c[0]);
    expect(updates).toContainEqual({ where: { id: 'sibling-1' }, data: { bannedIdFingerprint: fingerprint('AADHAAR', 'XXXX-XXXX-5678', '1990-02-03') } });
    expect(updates.filter((u) => u.where.id === 'sibling-2')).toEqual([]);
  });

  describe('a deleted account has no ID details left, only the fingerprint kept at deletion', () => {
    const deleted = (daysAgo: number) =>
      userRow({ phone: null, idType: null, idNumberMasked: null, dob: null, deletedAt: new Date(Date.now() - daysAgo * 86_400_000), deletedIdFingerprint: 'kept-fp' });

    it('within 90 days: moves it to the banned fingerprint and clears the kept copy', async () => {
      const { service, prisma } = setup(deleted(10));

      await service.ban(ADMIN_ID, USER_ID, 'Harassment');

      expect(prisma.user.update.mock.calls[0][0].data).toEqual({
        bannedAt: expect.any(Date),
        banReason: 'Harassment',
        bannedIdFingerprint: 'kept-fp',
        deletedIdFingerprint: null,
      });
    });

    it('after 90 days: copies nothing, as the kept fingerprint is stale', async () => {
      const { service, prisma } = setup(deleted(100));

      await service.ban(ADMIN_ID, USER_ID, 'Harassment');

      expect(prisma.user.update.mock.calls[0][0].data).toEqual({ bannedAt: expect.any(Date), banReason: 'Harassment' });
    });

    it('prefers the live ID details when there are some', async () => {
      const { service, prisma } = setup(userRow({ deletedIdFingerprint: 'kept-fp' }));
      prisma.user.findMany.mockResolvedValue([]);

      await service.ban(ADMIN_ID, USER_ID, 'Harassment');

      expect(prisma.user.update.mock.calls[0][0].data.bannedIdFingerprint).toBe(USER_FINGERPRINT);
      expect(prisma.user.update.mock.calls[0][0].data).not.toHaveProperty('deletedIdFingerprint');
    });
  });

  it('bans a deleted account by its stored hash (it has no phone left), and updates an entry that already exists', async () => {
    const { service, prisma } = setup(userRow({ phone: null, phoneHash: 'hash-1' }));

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');
    expect(prisma.bannedPhone.findFirst.mock.calls[0][0].where).toEqual({ OR: [{ phoneHash: 'hash-1' }] });
    expect(prisma.bannedPhone.create.mock.calls[0][0].data).toEqual({ phoneHash: 'hash-1', reason: 'Harassment' });

    prisma.bannedPhone.findFirst.mockResolvedValue({ id: 'bp-1' });
    await service.ban(ADMIN_ID, USER_ID, 'Again');
    expect(prisma.bannedPhone.update.mock.calls[0][0]).toEqual({ where: { id: 'bp-1' }, data: { phoneHash: 'hash-1', reason: 'Again' } });
  });

  it('also bans every other live account with the same phone hash: marks them, revokes their tokens, audits each, disconnects them', async () => {
    const { service, prisma, realtime } = setup();
    prisma.user.findMany.mockResolvedValue([{ id: 'sibling-1' }, { id: 'sibling-2' }]);

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    expect(prisma.user.findMany.mock.calls[0][0]).toMatchObject({
      where: { phoneHash: 'hash-1', id: { not: USER_ID }, deletedAt: null, bannedAt: null, role: { not: 'ADMIN' } },
    });
    expect(prisma.user.updateMany.mock.calls[0][0]).toEqual({
      where: { id: { in: ['sibling-1', 'sibling-2'] } },
      data: { bannedAt: expect.any(Date), banReason: 'Harassment' },
    });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: { in: ['sibling-1', 'sibling-2'] }, revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(audit(prisma).map((a: { targetUserId: string }) => a.targetUserId)).toEqual([USER_ID, 'sibling-1', 'sibling-2']);
    expect(audit(prisma)[1]).toMatchObject({ action: 'USER_BANNED', details: { reason: 'Harassment', sameNumberAs: USER_ID } });
    expect(realtime.disconnectUser.mock.calls.map((c) => c[0])).toEqual([USER_ID, 'sibling-1', 'sibling-2']);
  });

  it('ends live location in the ban transaction for every account banned with it: their shares, shares on their matches, and shares in the groups they host', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([{ id: 'sibling-1' }]);

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    const ids = { in: [USER_ID, 'sibling-1'] };
    expect(prisma.locationShare.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ ownerId: ids }, { audience: 'MATCH', request: { OR: [{ fromUserId: ids }, { toUserId: ids }] } }, { audience: 'GROUP', trip: { ownerId: ids } }],
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('looks for no other accounts when the user has no phone hash yet', async () => {
    const { service, prisma } = setup(userRow({ phoneHash: null }));

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('disconnects the banned user\'s sockets after the ban is stored', async () => {
    const { service, realtime } = setup();

    await service.ban(ADMIN_ID, USER_ID, 'Harassment');

    expect(realtime.disconnectUser).toHaveBeenCalledWith(USER_ID);
  });

  describe('group trips', () => {
    it('removes the banned user from every group (MEMBER and PENDING rows become REMOVED) and closes the open group trips they host, in the ban transaction', async () => {
      const { service, prisma } = setup();
      prisma.user.findMany.mockResolvedValue([]); // no other account on the same number

      await service.ban(ADMIN_ID, USER_ID, 'Harassment');

      expect(prisma.tripMember.updateManyAndReturn.mock.calls[0][0]).toEqual({
        where: { userId: { in: [USER_ID] }, status: { in: ['MEMBER', 'PENDING'] } },
        data: { status: 'REMOVED' },
        select: { tripId: true, userId: true },
      });
      expect(prisma.trip.updateMany).toHaveBeenCalledWith({ where: { ownerId: { in: [USER_ID] }, isGroup: true, status: 'OPEN' }, data: { status: 'CLOSED' } });
      expect(prisma.tripMember.updateManyAndReturn.mock.calls[1][0]).toMatchObject({ where: { status: 'PENDING', trip: { isGroup: true, ownerId: { in: [USER_ID] } } }, data: { status: 'DECLINED' } });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('does the same for every other account banned with the same phone', async () => {
      const { service, prisma } = setup();
      prisma.user.findMany.mockResolvedValue([{ id: 'sibling-1' }]);

      await service.ban(ADMIN_ID, USER_ID, 'Harassment');

      expect(prisma.tripMember.updateManyAndReturn.mock.calls[0][0].where.userId).toEqual({ in: [USER_ID, 'sibling-1'] });
    });

    it('after the commit, tells the people of each affected group; the ban is not named', async () => {
      const { service, prisma, realtime } = setup();
      prisma.tripMember.updateManyAndReturn.mockResolvedValueOnce([{ tripId: 'g1', userId: USER_ID }]).mockResolvedValue([]);
      prisma.tripMember.findMany.mockResolvedValue([{ tripId: 'g1', userId: 'host' }]);

      await service.ban(ADMIN_ID, USER_ID, 'Harassment');

      expect(realtime.emit).toHaveBeenCalledWith(['host', USER_ID], 'group-updated', { tripId: 'g1' });
      expect(JSON.stringify(realtime.emit.mock.calls)).not.toMatch(/Harassment|ban/i);
    });

    it('a ban that fails (admin target) changes no group', async () => {
      const { service, prisma } = setup(userRow({ role: 'ADMIN' }));
      await expect(service.ban(ADMIN_ID, USER_ID, 'because')).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.tripMember.updateManyAndReturn).not.toHaveBeenCalled();
    });
  });

  it('refuses to ban an admin', async () => {
    const { service, prisma } = setup(userRow({ role: 'ADMIN' }));
    await expect(service.ban(ADMIN_ID, USER_ID, 'because')).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('answers 404 when banning an unknown user', async () => {
    await expect(setup(null).service.ban(ADMIN_ID, USER_ID, 'because')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('unbans: clears the mark and the reason, removes the banned phone, and audits', async () => {
    const { service, prisma } = setup(userRow({ bannedAt: new Date() }));

    await service.unban(ADMIN_ID, USER_ID);

    expect(prisma.user.update.mock.calls[0][0]).toEqual({ where: { id: USER_ID }, data: { bannedAt: null, banReason: null, bannedIdFingerprint: null } });
    expect(prisma.bannedPhone.deleteMany).toHaveBeenCalledWith({ where: { OR: [{ phone: '+919876543210' }, { phoneHash: 'hash-1' }] } });
    expect(audit(prisma)[0]).toMatchObject({ action: 'USER_UNBANNED', targetUserId: USER_ID });
  });

  it('answers 409 and audits nothing when the user is not banned; 404 for an unknown user', async () => {
    const { service, prisma } = setup(userRow({ bannedAt: null }));
    await expect(service.unban(ADMIN_ID, USER_ID)).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
    await expect(setup(null).service.unban(ADMIN_ID, USER_ID)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.listBanned', () => {
  it('lists banned users newest ban first, 100 at most, with the stored reason', async () => {
    const { service, prisma } = setup();
    prisma.user.findMany.mockResolvedValue([userRow({ bannedAt: new Date('2026-12-12T01:00:00Z'), banReason: 'Harassment reports' })]);

    const items = await service.listBanned();

    const args = prisma.user.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ where: { bannedAt: { not: null } }, orderBy: { bannedAt: 'desc' }, take: 100 });
    expect(items).toEqual([
      { id: USER_ID, name: 'Asha Rao', photoUrl: 'https://photo', bannedAt: '2026-12-12T01:00:00.000Z', banReason: 'Harassment reports' },
    ]);
    expect(JSON.stringify(items)).not.toMatch(/phone|\+91/);
  });
});

describe('AdminService.listReports and resolveReport', () => {
  const report = (overrides = {}) => ({
    id: 'report-1',
    reportedUserId: USER_ID,
    status: 'OPEN',
    ...overrides,
  });

  it('lists reports with reporter and reported summaries, oldest first', async () => {
    const { service, prisma } = setup();
    prisma.report.findMany.mockResolvedValue([
      {
        id: 'report-1',
        reason: 'SPAM',
        details: 'ads',
        createdAt: new Date('2026-12-11T00:00:00Z'),
        reporter: { id: 'r1', name: 'Rita' },
        reported: userRow({ bannedAt: null }),
      },
    ]);

    const items = await service.listReports('OPEN');

    expect(prisma.report.findMany.mock.calls[0][0]).toMatchObject({ where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' }, take: 50 });
    expect(items).toEqual([
      {
        id: 'report-1',
        reason: 'SPAM',
        details: 'ads',
        createdAt: '2026-12-11T00:00:00.000Z',
        albumPhotoUrl: null,
        reporter: { id: 'r1', name: 'Rita' },
        reported: { id: USER_ID, name: 'Asha Rao', photoUrl: 'https://photo', verificationStatus: 'PENDING', bannedAt: null },
      },
    ]);
  });

  it('DISMISS claims the OPEN report with a conditional update, without banning', async () => {
    const { service, prisma } = setup();
    prisma.report.findUnique.mockResolvedValue(report());

    await service.resolveReport(ADMIN_ID, 'report-1', { action: 'DISMISS', note: 'no evidence' });

    expect(prisma.report.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'report-1', status: 'OPEN' },
      data: { status: 'DISMISSED', resolutionNote: 'no evidence', resolvedAt: expect.any(Date) },
    });
    expect(prisma.bannedPhone.create).not.toHaveBeenCalled();
    expect(audit(prisma)[0]).toMatchObject({ action: 'REPORT_RESOLVED', targetUserId: USER_ID, details: { reportId: 'report-1', action: 'DISMISS' } });
  });

  it('BAN bans the reported user and marks the report ACTIONED', async () => {
    const { service, prisma, realtime } = setup();
    prisma.user.findMany.mockResolvedValue([]);
    prisma.report.findUnique.mockResolvedValue(report());

    await service.resolveReport(ADMIN_ID, 'report-1', { action: 'BAN' });

    expect(prisma.bannedPhone.create).toHaveBeenCalled();
    expect(realtime.disconnectUser).toHaveBeenCalledWith(USER_ID);
    expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    expect(prisma.report.updateMany.mock.calls[0][0].data.status).toBe('ACTIONED');
    expect(audit(prisma).map((a: { action: string }) => a.action)).toEqual(['USER_BANNED', 'REPORT_RESOLVED']);
    // The groups too: a ban through a report removes the user from every group.
    expect(prisma.tripMember.updateManyAndReturn.mock.calls[0][0].data).toEqual({ status: 'REMOVED' });
  });

  it('answers 409 and does nothing else when another admin resolved the report first (0 rows updated)', async () => {
    const { service, prisma } = setup();
    prisma.report.findUnique.mockResolvedValue(report());
    prisma.report.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.resolveReport(ADMIN_ID, 'report-1', { action: 'BAN' })).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.bannedPhone.create).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown report', async () => {
    const { service, prisma } = setup();
    prisma.report.findUnique.mockResolvedValue(null);
    await expect(service.resolveReport(ADMIN_ID, 'nope', { action: 'BAN' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminService.listReviews and resolveReview', () => {
  const review = (overrides = {}) => ({
    id: 'review-1',
    stars: 1,
    comment: 'Rude',
    createdAt: new Date('2026-12-11T00:00:00Z'),
    reviewerId: 'rv1',
    revieweeId: USER_ID,
    request: { trip: { destCity: { name: 'Manali' }, dateFrom: new Date('2026-12-01T00:00:00Z'), dateTo: new Date('2026-12-05T00:00:00Z'), dateFlex: 'ANYTIME' } },
    reviewer: { id: 'rv1', name: 'Rita' },
    reviewee: userRow({ bannedAt: null }),
    ...overrides,
  });

  it('lists unchecked ratings of 1 or 2 stars about live accounts, oldest first, 100 at most, in the agreed shape', async () => {
    const { service, prisma } = setup();
    prisma.review.findMany.mockResolvedValue([review()]);

    const items = await service.listReviews();

    expect(prisma.review.findMany.mock.calls[0][0]).toMatchObject({
      where: { stars: { lte: 2 }, checkedAt: null, reviewee: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    expect(prisma.review.findMany.mock.calls[0][0].include.request).toEqual({
      select: { trip: { select: { destCity: { select: { name: true } }, dateFrom: true, dateTo: true, dateFlex: true } } },
    });
    expect(items).toEqual([
      {
        id: 'review-1',
        stars: 1,
        comment: 'Rude',
        createdAt: '2026-12-11T00:00:00.000Z',
        trip: { destCity: 'Manali', dateFrom: '2026-12-01', dateTo: '2026-12-05', dateFlex: 'ANYTIME' },
        reviewer: { id: 'rv1', name: 'Rita' },
        reviewee: { id: USER_ID, name: 'Asha Rao', photoUrl: 'https://photo', verificationStatus: 'PENDING', bannedAt: null },
        revieweeReportedReviewer: false,
      },
    ]);
  });

  it('flags a review whose subject has reported its author, and looks that up in one query', async () => {
    const { service, prisma } = setup();
    prisma.review.findMany.mockResolvedValue([review(), review({ id: 'review-2', reviewerId: 'rv2', reviewer: { id: 'rv2', name: 'Ravi' } })]);
    prisma.report.findMany.mockResolvedValue([{ reporterId: USER_ID, reportedUserId: 'rv2' }]);

    const items = await service.listReviews();

    expect(items.map((item) => item.revieweeReportedReviewer)).toEqual([false, true]);
    expect(prisma.report.findMany).toHaveBeenCalledTimes(1);
  });

  it('asks for no reports when the queue is empty', async () => {
    const { service, prisma } = setup();
    expect(await service.listReviews()).toEqual([]);
    expect(prisma.report.findMany).not.toHaveBeenCalled();
  });

  it.each([
    ['KEEP', false],
    ['HIDE', true],
  ] as const)('%s claims the unchecked review with a conditional update (hidden: %s), without banning', async (action, hidden) => {
    const { service, prisma } = setup();
    prisma.review.findUnique.mockResolvedValue(review());

    await service.resolveReview(ADMIN_ID, 'review-1', { action, note: 'ok' });

    const call = prisma.review.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'review-1', checkedAt: null });
    expect(call.data.checkedAt).toEqual(expect.any(Date));
    expect(call.data.hiddenAt !== undefined).toBe(hidden);
    expect(prisma.bannedPhone.create).not.toHaveBeenCalled();
    expect(audit(prisma)).toEqual([{ adminId: ADMIN_ID, action: 'REVIEW_RESOLVED', targetUserId: USER_ID, details: { reviewId: 'review-1', action, note: 'ok' } }]);
  });

  it('BAN bans the reviewee (not the author), keeps the review unhidden and disconnects them after the commit', async () => {
    const { service, prisma, realtime } = setup();
    prisma.user.findMany.mockResolvedValue([]);
    prisma.review.findUnique.mockResolvedValue(review());

    await service.resolveReview(ADMIN_ID, 'review-1', { action: 'BAN' });

    expect(prisma.user.findUnique.mock.calls[0][0]).toEqual({ where: { id: USER_ID } });
    expect(prisma.user.update.mock.calls[0][0].data.banReason).toBe('Banned after review review-1');
    expect(prisma.review.updateMany.mock.calls[0][0].data.hiddenAt).toBeUndefined();
    expect(realtime.disconnectUser).toHaveBeenCalledWith(USER_ID);
    expect(audit(prisma).map((a: { action: string }) => a.action)).toEqual(['USER_BANNED', 'REVIEW_RESOLVED']);
    // The groups too: a ban through a review removes the user from every group.
    expect(prisma.tripMember.updateManyAndReturn.mock.calls[0][0].data).toEqual({ status: 'REMOVED' });
  });

  it('answers 409 and does nothing else when another admin checked it first (0 rows updated)', async () => {
    const { service, prisma } = setup();
    prisma.review.findUnique.mockResolvedValue(review());
    prisma.review.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.resolveReview(ADMIN_ID, 'review-1', { action: 'BAN' })).rejects.toMatchObject({ status: 409, message: 'Review is already checked' });

    expect(prisma.bannedPhone.create).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown review', async () => {
    const { service, prisma } = setup();
    prisma.review.findUnique.mockResolvedValue(null);
    await expect(service.resolveReview(ADMIN_ID, 'nope', { action: 'KEEP' })).rejects.toMatchObject({ status: 404, message: 'Review not found' });
  });
});

describe('AdminService.auditLog', () => {
  const entry = (overrides = {}) => ({
    id: 'a1',
    adminId: ADMIN_ID,
    action: 'ID_APPROVED',
    targetUserId: USER_ID,
    details: null,
    createdAt: new Date('2026-12-12T00:00:00Z'),
    ...overrides,
  });

  it('returns the newest entries first with the requested limit, plus admin and target names', async () => {
    const { service, prisma } = setup();
    prisma.auditLog.findMany.mockResolvedValue([entry()]);
    prisma.user.findMany.mockResolvedValue([
      { id: ADMIN_ID, name: 'Founder One' },
      { id: USER_ID, name: 'Asha Rao' },
    ]);

    const entries = await service.auditLog(25);

    expect(prisma.auditLog.findMany.mock.calls[0][0]).toMatchObject({ orderBy: { createdAt: 'desc' }, take: 25 });
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany.mock.calls[0][0].where.id.in.sort()).toEqual([ADMIN_ID, USER_ID].sort());
    expect(entries[0]).toEqual({
      id: 'a1',
      adminId: ADMIN_ID,
      admin: { id: ADMIN_ID, name: 'Founder One', deleted: false },
      action: 'ID_APPROVED',
      targetUserId: USER_ID,
      target: { id: USER_ID, name: 'Asha Rao' },
      details: null,
      createdAt: '2026-12-12T00:00:00.000Z',
    });
  });

  it('tells an admin who has not set a name apart from a deleted admin', async () => {
    const { service, prisma } = setup();
    prisma.auditLog.findMany.mockResolvedValue([entry(), entry({ id: 'a2', adminId: 'gone-admin' })]);
    prisma.user.findMany.mockResolvedValue([
      { id: ADMIN_ID, name: null, deletedAt: null },
      { id: 'gone-admin', name: null, deletedAt: new Date('2026-12-01T00:00:00Z') },
    ]);

    const [unnamed, deleted] = await service.auditLog(100);

    expect(unnamed.admin).toEqual({ id: ADMIN_ID, name: null, deleted: false });
    expect(deleted.admin).toEqual({ id: 'gone-admin', name: null, deleted: true });
  });

  it('gives a null name when the admin or target row is gone, and a null target when there is none', async () => {
    const { service, prisma } = setup();
    prisma.auditLog.findMany.mockResolvedValue([entry(), entry({ id: 'a2', targetUserId: null })]);
    prisma.user.findMany.mockResolvedValue([]);

    const [withTarget, withoutTarget] = await service.auditLog(100);

    expect(withTarget.admin).toEqual({ id: ADMIN_ID, name: null, deleted: true });
    expect(withTarget.target).toEqual({ id: USER_ID, name: null });
    expect(withoutTarget.target).toBeNull();
  });
});
