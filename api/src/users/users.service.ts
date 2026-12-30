import { BadRequestException, ConflictException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'node:crypto';
import { City, Prisma, Role, User, VerificationStatus } from '@prisma/client';
import { AccountLimitException } from '../auth/account-limit.exception';
import { AccountSuspendedException } from '../auth/account-suspended.exception';
import { TermsRequiredException } from '../auth/terms-required.exception';
import { idFingerprint, KEEP_DELETED_ID_FINGERPRINT_DAYS } from '../common/id-fingerprint';
import { hashPhone } from '../common/phone-hash';
import { announceGroupChanges, leaveGroups } from '../groups/group-lifecycle';
import { announceEnded, endSharesOfUsers } from '../location/location-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StorageService, UploadFolder } from '../storage/storage.service';
import { IdVerificationDto, UpdateMeDto, UploadUrlDto } from './dto';
import { SELFIE_POSES, SelfiePose, selfiePoseText } from './selfie-poses';
import { isProfileComplete, maskIdLast4 } from './user-view';

const CAN_SUBMIT_ID: VerificationStatus[] = [VerificationStatus.NONE, VerificationStatus.REJECTED];
const ID_ALREADY_SUBMITTED = 'ID verification is already pending or approved';
const MAX_ACCOUNTS_PER_NUMBER = 3;
const ACCOUNT_LIMIT_WINDOW_DAYS = 90;

type UserWithCity = User & { homeCity: City | null };

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  private readonly adminPhones: Set<string>;
  private readonly phoneHashSecret: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
    private readonly realtime: RealtimeService,
  ) {
    this.phoneHashSecret = config.getOrThrow<string>('PHONE_HASH_SECRET');
    this.adminPhones = new Set(
      (config.get<string>('ADMIN_PHONES') ?? '')
        .split(',')
        .map((phone) => phone.trim())
        .filter(Boolean),
    );
  }

  // Runs on every authenticated request: the token alone is not enough, a banned or deleted user must be refused at once.
  async loadActiveUser(userId: string, allowBanned = false) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, phone: true, role: true, bannedAt: true, deletedAt: true },
    });
    if (!user || user.deletedAt) throw new UnauthorizedException();
    if (user.bannedAt && !allowBanned) throw new AccountSuspendedException();
    return { id: user.id, role: await this.syncAdminRole(user) };
  }

  // ADMIN_PHONES is the only source of admins: listed phones gain the role, removed phones lose it.
  async syncAdminRole(user: { id: string; phone: string | null; role: Role }) {
    const role = user.phone && this.adminPhones.has(user.phone) ? Role.ADMIN : Role.USER;
    if (role !== user.role) await this.prisma.user.update({ where: { id: user.id }, data: { role } });
    return role;
  }

  async findOrCreateByPhone(phone: string, acceptTerms?: boolean) {
    const phoneHash = hashPhone(this.phoneHashSecret, phone);
    const existing = await this.prisma.user.findUnique({ where: { phone }, include: { homeCity: true } });
    if (existing) {
      // Accounts that existed before the hash was introduced get it on their next login.
      if (!existing.phoneHash) await this.prisma.user.update({ where: { id: existing.id }, data: { phoneHash } });
      return { user: { ...existing, phoneHash }, isNewUser: false };
    }
    if (acceptTerms !== true) throw new TermsRequiredException();
    const user = await this.prisma.user.create({ data: { phone, phoneHash, termsAcceptedAt: new Date() }, include: { homeCity: true } });
    return { user, isNewUser: true };
  }

  // Deleted accounts count, so deleting and signing up again does not reset the limit. Called for numbers without an account only.
  async assertCanCreateAccount(phone: string) {
    const since = new Date(Date.now() - ACCOUNT_LIMIT_WINDOW_DAYS * 86_400_000);
    const count = await this.prisma.user.count({ where: { phoneHash: hashPhone(this.phoneHashSecret, phone), createdAt: { gte: since } } });
    if (count >= MAX_ACCOUNTS_PER_NUMBER) {
      this.logger.warn(`Account refused: a number has ${count} accounts in the last ${ACCOUNT_LIMIT_WINDOW_DAYS} days`);
      throw new AccountLimitException();
    }
  }

  async isRegistered(phone: string) {
    return Boolean(await this.prisma.user.findUnique({ where: { phone }, select: { id: true } }));
  }

  async getMe(userId: string) {
    return this.toView(await this.findUser(userId));
  }

  async updateMe(userId: string, dto: UpdateMeDto) {
    const current = await this.findUser(userId);
    if (dto.homeCityId !== undefined) {
      const city = await this.prisma.city.findUnique({ where: { id: dto.homeCityId } });
      if (!city) throw new BadRequestException('Unknown homeCityId');
    }
    let photoEtag: string | undefined;
    if (dto.photoKey !== undefined) photoEtag = await this.assertOwnUpload('photos', userId, dto.photoKey);

    // What the founders checked (name, date of birth, gender, face photo) changed, so it needs a new check.
    const identityChanged =
      (dto.name !== undefined && dto.name !== current.name) ||
      (dto.dob !== undefined && dto.dob !== current.dob?.toISOString().slice(0, 10)) ||
      (dto.gender !== undefined && dto.gender !== current.gender) ||
      (dto.photoKey !== undefined && (dto.photoKey !== current.photoKey || photoEtag !== current.photoEtag));
    const inCheckOrChecked: VerificationStatus[] = [VerificationStatus.PENDING, VerificationStatus.APPROVED];

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        name: dto.name,
        dob: dto.dob === undefined ? undefined : new Date(`${dto.dob}T00:00:00Z`),
        gender: dto.gender,
        homeCityId: dto.homeCityId,
        languages: dto.languages,
        bio: dto.bio === '' ? null : dto.bio,
        // Undefined keeps the saved value (an old app sends none of these); null or [] clears it.
        travelStyle: dto.travelStyle,
        sleepHabit: dto.sleepHabit,
        smoking: dto.smoking,
        drinking: dto.drinking,
        interests: dto.interests,
        instagram: dto.instagram === '' ? null : dto.instagram,
        prompts: dto.prompts as Prisma.InputJsonValue | undefined,
        photoKey: dto.photoKey,
        photoEtag,
        notifyNewTravellers: dto.notifyNewTravellers,
        verificationStatus: identityChanged && inCheckOrChecked.includes(current.verificationStatus) ? VerificationStatus.PENDING : undefined,
      },
      include: { homeCity: true },
    });
    return this.toView(user);
  }

  // Everything that identifies the person goes; the row stays so requests and the audit log keep their links.
  // Reports about the user stay too (safety and legal record).
  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { phone: true, phoneHash: true, idType: true, idNumberMasked: true, dob: true } });
    if (!user) throw new UnauthorizedException();
    // The hash outlives the phone: a ban placed after the deletion still reaches the number.
    const phoneHash = user.phoneHash ?? (user.phone ? hashPhone(this.phoneHashSecret, user.phone) : null);

    const { cancelled, groups, ended } = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: {
          deletedAt: new Date(),
          // The ID details go, but a ban placed within 90 days of the deletion can still record their fingerprint.
          deletedIdFingerprint: idFingerprint(this.phoneHashSecret, user),
          // Null frees the number to sign up again. A BannedPhone row still blocks a banned number.
          phone: null,
          phoneHash,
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
          // The selfie files go with the rest in deleteUserFiles below.
          selfieKey: null,
          selfieEtag: null,
          selfiePose: null,
          idNumberMasked: null,
          idType: null,
          idSubmittedAt: null,
          rejectionReason: null,
          verificationStatus: VerificationStatus.NONE,
        },
      });
      // shortcut: purge runs on each deletion, not on a timer; add a scheduled job if deletions become rare.
      await tx.user.updateMany({
        where: { deletedAt: { lt: new Date(Date.now() - KEEP_DELETED_ID_FINGERPRINT_DAYS * 86_400_000) }, deletedIdFingerprint: { not: null } },
        data: { deletedIdFingerprint: null },
      });
      await tx.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.trip.updateMany({ where: { ownerId: userId, status: 'OPEN' }, data: { status: 'CLOSED' } });
      // Free text the person wrote, and the train ticket data (BR-20f).
      await tx.trip.updateMany({ where: { ownerId: userId }, data: { note: null, trainNumber: null, trainName: null, trainDate: null, trainCoach: null } });
      await tx.message.updateMany({ where: { senderId: userId }, data: { body: '', deletedAt: new Date() } });
      await tx.groupMessage.updateMany({ where: { senderId: userId }, data: { body: '', deletedAt: new Date() } });
      // A blank plan row is useless, so the rows whose words this person last wrote go. Their ticks on other rows stay.
      await tx.planItem.deleteMany({ where: { authorId: userId } });
      // Photos are the person's own: gone from every album (the files go with deleteUserFiles below).
      await tx.albumPhoto.deleteMany({ where: { uploaderId: userId } });
      // Expenses stay, so nobody else's balance moves; only the words go and the person shows as a deleted user.
      await tx.expense.updateMany({ where: { payerId: userId }, data: { description: '' } });
      // The person leaves every group; the groups they host end (their open trips are closed above).
      const groups = await leaveGroups(tx, [userId], 'LEFT');
      await tx.notification.deleteMany({ where: { userId } });
      await tx.pushSubscription.deleteMany({ where: { userId } });
      // Likes and passes are private: none of them, made by or about this person, outlives the account.
      await tx.swipe.deleteMany({ where: { OR: [{ trip: { ownerId: userId } }, { targetTrip: { ownerId: userId } }] } });
      // Comments are free text: gone on both sides. The stars stay, without a name, in the other person's average.
      await tx.review.updateMany({ where: { OR: [{ reviewerId: userId }, { revieweeId: userId }] }, data: { comment: null } });
      if (user.phone) await tx.otpCode.deleteMany({ where: { phone: user.phone } });
      const cancelled = await tx.request.updateManyAndReturn({
        where: { status: 'ACCEPTED', OR: [{ fromUserId: userId }, { toUserId: userId }] },
        data: { status: 'CANCELLED' },
        select: { id: true, fromUserId: true, toUserId: true },
      });
      // Their live location goes with them, and so does what others share in the matches and groups that just ended.
      const ended = await endSharesOfUsers(tx, [userId]);
      return { cancelled, groups, ended };
    });
    // After the commit: a storage failure must not undo the deletion of the account.
    await this.storage.deleteUserFiles(userId);
    await announceEnded(this.prisma, this.realtime, ended);
    this.realtime.emitCancelled(cancelled);
    await announceGroupChanges(this.prisma, this.realtime, groups);
    this.realtime.disconnectUser(userId);
  }

  // The pose is shown before the camera starts, so it has its own route: the upload URL needs the file size, known only after capture.
  async issueSelfiePose(userId: string) {
    const user = await this.findUser(userId);
    this.assertCanSubmitId(user);
    // A pose that was issued and not used yet stays: asking again (a retake, a second tab) must not re-roll it.
    if (user.selfiePose && !user.selfieKey) return { pose: user.selfiePose, text: selfiePoseText(user.selfiePose) };
    const poses = Object.keys(SELFIE_POSES) as SelfiePose[];
    const pose = poses[randomInt(poses.length)];
    // A new pose detaches the selfie of an earlier (rejected) submission: it was taken for the old pose.
    // The status in the where makes this lose against a submit that landed after the check above.
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, verificationStatus: { in: CAN_SUBMIT_ID } },
      data: { selfiePose: pose, selfieKey: null, selfieEtag: null },
    });
    if (count === 0) throw new ConflictException(ID_ALREADY_SUBMITTED);
    return { pose, text: SELFIE_POSES[pose] };
  }

  createUploadUrl(folder: UploadFolder, userId: string, dto: UploadUrlDto) {
    return this.storage.createUploadUrl(folder, userId, dto.contentType, dto.contentLength);
  }

  async submitIdVerification(userId: string, dto: IdVerificationDto) {
    const user = await this.findUser(userId);
    this.assertCanSubmitId(user);
    // An app from before selfies. The DTO field is optional on purpose, so this message reaches the app.
    if (!dto.selfieKey) throw new BadRequestException('Update Saathi to the latest version to verify your ID. We now also need a selfie.');
    // A selfie still attached means its pose was used by an earlier submission: ask for a new pose.
    if (!user.selfiePose || user.selfieKey) throw new ConflictException('Take your selfie again');
    const idImageEtag = await this.assertOwnUpload('ids', userId, dto.idImageKey);
    const selfieEtag = await this.assertOwnUpload('selfies', userId, dto.selfieKey);

    // The where makes this lose against a pose request that landed during the storage checks: PENDING must never have no selfie.
    const { count } = await this.prisma.user.updateMany({
      where: { id: userId, verificationStatus: { in: CAN_SUBMIT_ID }, selfiePose: user.selfiePose, selfieKey: null },
      data: {
        verificationStatus: VerificationStatus.PENDING,
        idType: dto.idType,
        idNumberMasked: maskIdLast4(dto.idLast4),
        idImageKey: dto.idImageKey,
        idImageEtag,
        selfieKey: dto.selfieKey,
        selfieEtag,
        idSubmittedAt: new Date(),
        rejectionReason: null,
      },
    });
    if (count === 0) throw new ConflictException('Take your selfie again');
    return this.toView(await this.findUser(userId));
  }

  async toView(user: UserWithCity) {
    return {
      id: user.id,
      phone: user.phone,
      name: user.name,
      dob: user.dob ? user.dob.toISOString().slice(0, 10) : null,
      gender: user.gender,
      homeCity: user.homeCity ? { id: user.homeCity.id, name: user.homeCity.name, state: user.homeCity.state } : null,
      languages: user.languages,
      bio: user.bio,
      travelStyle: user.travelStyle,
      sleepHabit: user.sleepHabit,
      smoking: user.smoking,
      drinking: user.drinking,
      interests: user.interests,
      instagram: user.instagram,
      prompts: user.prompts,
      photoUrl: await this.storage.createViewUrl(user.photoKey, user.photoEtag),
      verificationStatus: user.verificationStatus,
      idType: user.idType,
      idNumberMasked: user.idNumberMasked,
      rejectionReason: user.rejectionReason,
      profileComplete: isProfileComplete(user),
      role: user.role,
      notifyNewTravellers: user.notifyNewTravellers,
    };
  }

  private assertCanSubmitId(user: UserWithCity) {
    if (!isProfileComplete(user)) throw new ConflictException('Complete your profile before verifying your ID');
    if (!CAN_SUBMIT_ID.includes(user.verificationStatus)) throw new ConflictException(ID_ALREADY_SUBMITTED);
  }

  private async findUser(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { homeCity: true } });
    if (!user) throw new UnauthorizedException();
    return user;
  }

  // Keys are random and only ever issued under the user's own prefix, so a matching key that
  // exists in storage is one this user was issued.
  private async assertOwnUpload(folder: UploadFolder, userId: string, key: string) {
    const ownKey = new RegExp(`^${folder}/${userId}/[0-9a-f-]{36}\\.(jpg|png|webp)$`);
    if (!ownKey.test(key)) throw new BadRequestException('Unknown upload key');
    return this.storage.assertImageUploaded(key);
  }
}

