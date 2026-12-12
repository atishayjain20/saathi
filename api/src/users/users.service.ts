import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { City, Role, User, VerificationStatus } from '@prisma/client';
import { AccountSuspendedException } from '../auth/account-suspended.exception';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService, UploadFolder } from '../storage/storage.service';
import { IdVerificationDto, UpdateMeDto, UploadUrlDto } from './dto';
import { isProfileComplete, maskIdLast4 } from './user-view';

type UserWithCity = User & { homeCity: City | null };

@Injectable()
export class UsersService {
  private readonly adminPhones: Set<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    config: ConfigService,
  ) {
    this.adminPhones = new Set(
      (config.get<string>('ADMIN_PHONES') ?? '')
        .split(',')
        .map((phone) => phone.trim())
        .filter(Boolean),
    );
  }

  // Runs on every authenticated request: the token alone is not enough, a banned or deleted user must be refused at once.
  async loadActiveUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, phone: true, role: true, bannedAt: true },
    });
    if (!user) throw new UnauthorizedException();
    if (user.bannedAt) throw new AccountSuspendedException();
    return { id: user.id, role: await this.syncAdminRole(user) };
  }

  // ADMIN_PHONES is the only source of admins: listed phones gain the role, removed phones lose it.
  async syncAdminRole(user: { id: string; phone: string; role: Role }) {
    const role = this.adminPhones.has(user.phone) ? Role.ADMIN : Role.USER;
    if (role !== user.role) await this.prisma.user.update({ where: { id: user.id }, data: { role } });
    return role;
  }

  async findOrCreateByPhone(phone: string) {
    const existing = await this.prisma.user.findUnique({ where: { phone }, include: { homeCity: true } });
    if (existing) return { user: existing, isNewUser: false };
    const user = await this.prisma.user.create({ data: { phone }, include: { homeCity: true } });
    return { user, isNewUser: true };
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
        photoKey: dto.photoKey,
        photoEtag,
        verificationStatus: identityChanged && inCheckOrChecked.includes(current.verificationStatus) ? VerificationStatus.PENDING : undefined,
      },
      include: { homeCity: true },
    });
    return this.toView(user);
  }

  createUploadUrl(folder: UploadFolder, userId: string, dto: UploadUrlDto) {
    return this.storage.createUploadUrl(folder, userId, dto.contentType, dto.contentLength);
  }

  async submitIdVerification(userId: string, dto: IdVerificationDto) {
    const user = await this.findUser(userId);
    if (!isProfileComplete(user)) throw new ConflictException('Complete your profile before verifying your ID');
    const canSubmit: VerificationStatus[] = [VerificationStatus.NONE, VerificationStatus.REJECTED];
    if (!canSubmit.includes(user.verificationStatus)) {
      throw new ConflictException('ID verification is already pending or approved');
    }
    const idImageEtag = await this.assertOwnUpload('ids', userId, dto.idImageKey);

    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        verificationStatus: VerificationStatus.PENDING,
        idType: dto.idType,
        idNumberMasked: maskIdLast4(dto.idLast4),
        idImageKey: dto.idImageKey,
        idImageEtag,
        idSubmittedAt: new Date(),
        rejectionReason: null,
      },
      include: { homeCity: true },
    });
    return this.toView(updated);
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
      photoUrl: await this.storage.createViewUrl(user.photoKey, user.photoEtag),
      verificationStatus: user.verificationStatus,
      idType: user.idType,
      idNumberMasked: user.idNumberMasked,
      rejectionReason: user.rejectionReason,
      profileComplete: isProfileComplete(user),
      role: user.role,
    };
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

