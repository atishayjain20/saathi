import { HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AccountSuspendedException } from './account-suspended.exception';
import { SmsSender } from './sms-sender';

const OTP_TTL_MS = 5 * 60 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const MAX_REQUESTS_PER_WINDOW = 3;
const REQUEST_WINDOW_MS = 10 * 60 * 1000;
const MAX_REQUESTS_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sms: SmsSender,
    private readonly config: ConfigService,
  ) {}

  async request(phone: string) {
    await this.assertNotBanned(phone);

    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');

    // The lock makes "count, then create" atomic per phone, so parallel requests cannot all pass the limit.
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${phone}))`;

      const now = Date.now();
      const sentToday = await tx.otpCode.findMany({
        where: { phone, createdAt: { gte: new Date(now - DAY_MS) } },
        select: { createdAt: true },
      });
      const sentRecently = sentToday.filter((otp) => otp.createdAt.getTime() >= now - REQUEST_WINDOW_MS);
      if (sentRecently.length >= MAX_REQUESTS_PER_WINDOW || sentToday.length >= MAX_REQUESTS_PER_DAY) {
        throw new HttpException('Too many codes requested. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
      }

      await tx.otpCode.create({
        data: { phone, codeHash: this.hash(code), expiresAt: new Date(now + OTP_TTL_MS) },
      });
    });
    await this.sms.sendOtp(phone, code);
  }

  async verify(phone: string, code: string) {
    await this.assertNotBanned(phone);

    const otp = await this.prisma.otpCode.findFirst({
      where: { phone, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp || otp.expiresAt <= new Date()) throw invalidCode();

    // The database counts the attempt, so parallel guesses cannot exceed the limit.
    const counted = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null, attempts: { lt: MAX_VERIFY_ATTEMPTS } },
      data: { attempts: { increment: 1 } },
    });
    if (counted.count === 0) throw invalidCode();

    if (!timingSafeEqual(Buffer.from(this.hash(code)), Buffer.from(otp.codeHash))) throw invalidCode();

    // A code works once, even if two requests carry it at the same time.
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (consumed.count === 0) throw invalidCode();
  }

  private async assertNotBanned(phone: string) {
    const banned = await this.prisma.bannedPhone.findUnique({ where: { phone } });
    if (banned) throw new AccountSuspendedException();
  }

  // Keyed hash: a leaked table alone cannot be brute-forced over the 1,000,000 possible codes.
  private hash(code: string) {
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_SECRET')).update(code).digest('hex');
  }
}

const invalidCode = () => new UnauthorizedException('Invalid or expired code');
