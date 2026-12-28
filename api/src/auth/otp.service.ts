import { HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { hashPhone } from '../common/phone-hash';
import { PrismaService } from '../prisma/prisma.service';
import { AccountSuspendedException } from './account-suspended.exception';
import { SmsSender } from './sms-sender';

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_REQUESTS_PER_WINDOW = 3;
const REQUEST_WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_CODES_MS = 48 * 60 * 60 * 1000;

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsSender,
    private readonly config: ConfigService,
  ) {}

  async request(phone: string) {
    await this.assertNotBanned(phone);

    // The widget provider makes and checks the code itself; then we keep its request id instead of a code hash.
    // The store-review phone is the exception: it has a fixed code, which is hashed and stored like any other, and no SMS is sent.
    const review = this.reviewCode(phone);
    const providerOwnsCode = !!this.sms.verifyOtp && !review;
    const code = review ?? (providerOwnsCode ? '' : randomInt(0, 1_000_000).toString().padStart(6, '0'));

    // The lock makes "count, then create" atomic per phone, so parallel requests cannot all pass the limit.
    const stored = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${phone}))`;

      const now = Date.now();
      // Old codes have no use (the rate limit looks back 24 hours), and each one ties a phone number to a time.
      await tx.otpCode.deleteMany({ where: { createdAt: { lt: new Date(now - KEEP_CODES_MS) } } });
      const sentToday = await tx.otpCode.findMany({
        where: { phone, createdAt: { gte: new Date(now - DAY_MS) } },
        select: { createdAt: true },
      });
      const sentRecently = sentToday.filter((otp) => otp.createdAt.getTime() >= now - REQUEST_WINDOW_MS);
      if (sentRecently.length >= MAX_REQUESTS_PER_WINDOW || sentToday.length >= MAX_REQUESTS_PER_DAY) {
        throw new HttpException('Too many codes requested. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
      }

      return tx.otpCode.create({
        data: { phone, codeHash: providerOwnsCode ? '' : this.hash(code), expiresAt: new Date(now + OTP_TTL_MS) },
      });
    });
    if (review) return;
    try {
      const requestId = await this.sms.sendOtp(phone, code);
      if (providerOwnsCode && this.sms.verifyOtp) {
        if (!requestId) throw new Error('The provider returned no request id');
        // shortcut: the request id lives in codeHash (no schema change); empty until the send succeeds.
        await this.prisma.otpCode.update({ where: { id: stored.id }, data: { codeHash: requestId } });
      }
    } catch (error) {
      // The user got no code, so it must not use up one of their requests. The sender has already logged the reason.
      await this.prisma.otpCode.deleteMany({ where: { id: stored.id } });
      this.logger.error(`Could not send an OTP: ${(error as Error).message}`);
      throw new ServiceUnavailableException('We could not send the code. Please try again in a moment.');
    }
  }

  // beforeConsume runs once the code is proven right and before it is used up, so a caller can refuse without wasting the code.
  async verify(phone: string, code: string, beforeConsume?: () => Promise<void>) {
    await this.assertNotBanned(phone);

    const otp = await this.prisma.otpCode.findFirst({
      where: { phone, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    const providerOwnsCode = !!this.sms.verifyOtp && !this.reviewCode(phone);
    if (!otp || otp.expiresAt <= new Date() || (providerOwnsCode && !otp.codeHash)) throw invalidCode();

    // The database counts the attempt, so parallel guesses cannot exceed the limit.
    const counted = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null, attempts: { lt: MAX_VERIFY_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count === 0) throw invalidCode();

    if (providerOwnsCode && this.sms.verifyOtp) {
      let approved: boolean;
      try {
        approved = await this.sms.verifyOtp(otp.codeHash, code);
      } catch (error) {
        // MSG91 could not be asked, which is not the user's mistake. The attempt is counted anyway, so this cannot be used to guess for free.
        this.logger.error(`Could not check an OTP: ${(error as Error).message}`);
        throw new ServiceUnavailableException('We could not check the code. Please try again in a moment.');
      }
      if (!approved) throw invalidCode();
    } else {
      // timingSafeEqual throws on different lengths, e.g. a provider request id left over from before the review login was set.
      const expected = Buffer.from(this.hash(code));
      const stored = Buffer.from(otp.codeHash);
      if (expected.length !== stored.length || !timingSafeEqual(expected, stored)) throw invalidCode();
    }

    await beforeConsume?.();

    // A code works once, even if two requests carry it at the same time.
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count === 0) throw invalidCode();
  }

  private async assertNotBanned(phone: string) {
    // A deleted account's number is banned by its hash only.
    const phoneHash = hashPhone(this.config.getOrThrow<string>('PHONE_HASH_SECRET'), phone);
    const banned = await this.prisma.bannedPhone.findFirst({ where: { OR: [{ phone }, { phoneHash }] } });
    if (banned) throw new AccountSuspendedException();
  }

  // shortcut: fixed code for one store-review account; remove the env vars after review. Both must be set; validateEnv enforces it.
  private reviewCode(phone: string) {
    const reviewPhone = this.config.get<string>('REVIEW_LOGIN_PHONE');
    const reviewCode = this.config.get<string>('REVIEW_LOGIN_CODE');
    return reviewPhone && reviewCode && phone === reviewPhone ? reviewCode : undefined;
  }

  // Keyed hash: a leaked table alone cannot be brute-forced over the 1,000,000 possible codes.
  private hash(code: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET')).update(code).digest('hex');
  }
}

const invalidCode = () => new UnauthorizedException('Invalid or expired code');
