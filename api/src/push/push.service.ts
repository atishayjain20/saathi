import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PushKind } from '@prisma/client';
import * as webpush from 'web-push';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterPushDto } from './dto';
import { FcmSender, parseServiceAccount } from './fcm';

export interface PushPayload {
  title: string;
  body: string;
  // Relative to the app base, for example chat/<requestId>.
  url: string;
  // A newer notification with the same tag replaces the older one on the device.
  tag: string;
}

const MAX_DEVICES_PER_USER = 10;
const ONE_DAY_SECONDS = 86_400;
const SEND_TIMEOUT_MS = 5_000;
const GONE = [404, 410];

// First word of the name, so a push shows "Asha", not "Asha Rao".
export const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || 'A traveller';

@Injectable()
export class PushService {
  private readonly logger = new Logger(PushService.name);
  private readonly vapid?: { publicKey: string; privateKey: string; subject: string };
  private readonly fcm?: FcmSender;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    // Empty values count as not set (docker compose passes "" for unset variables).
    const publicKey = config.get<string>('VAPID_PUBLIC_KEY');
    const privateKey = config.get<string>('VAPID_PRIVATE_KEY');
    const subject = config.get<string>('VAPID_SUBJECT');
    if (publicKey && privateKey && subject) this.vapid = { publicKey, privateKey, subject };
    // The environment check already refused an unusable value, so null here only means not set.
    const accountJson = config.get<string>('FCM_SERVICE_ACCOUNT_JSON');
    const account = accountJson ? parseServiceAccount(accountJson) : null;
    if (account) this.fcm = new FcmSender(account);
  }

  config() {
    return { webPushKey: this.vapid?.publicKey ?? null, fcm: this.fcm !== undefined };
  }

  // Called after the commit of the event it announces. Not awaited by callers and never throws: a push can never fail a request.
  notify(userIds: string[], push: PushPayload) {
    this.deliver(userIds, push).catch((error) => this.logger.warn(`Push failed: ${error instanceof Error ? error.message : 'unknown error'}`));
  }

  async deliver(userIds: string[], push: PushPayload) {
    const { vapid, fcm } = this;
    if (!vapid && !fcm) return;
    const subscriptions = await this.prisma.pushSubscription.findMany({
      where: { userId: { in: userIds }, user: { bannedAt: null, deletedAt: null } },
    });
    // No retries: push is best effort, and the in-app notification still shows the event.
    await Promise.allSettled(
      subscriptions.map(async ({ kind, endpoint, p256dh, auth }) => {
        if (kind === 'FCM') {
          if (fcm && (await fcm.send(endpoint, push)) === 'gone') await this.prisma.pushSubscription.deleteMany({ where: { endpoint } });
          return;
        }
        if (!vapid || !p256dh || !auth) return;
        try {
          await webpush.sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(push), {
            vapidDetails: vapid,
            TTL: ONE_DAY_SECONDS,
            urgency: 'high',
            timeout: SEND_TIMEOUT_MS,
          });
        } catch (error) {
          const status = (error as { statusCode?: number }).statusCode;
          if (status !== undefined && GONE.includes(status)) {
            await this.prisma.pushSubscription.deleteMany({ where: { endpoint } });
          } else {
            // The endpoint is a capability URL, so only the status is logged.
            this.logger.warn(`Web push failed with status ${status ?? 'none'}`);
          }
        }
      }),
    );
  }

  // Lets a person check that push reaches their phone. The count only includes devices this server can send to.
  async test(userId: string) {
    const { webPushKey, fcm } = this.config();
    if (!webPushKey && !fcm) throw new ConflictException('Push notifications are not set up yet');
    const kind = { in: [...(webPushKey ? [PushKind.WEB] : []), ...(fcm ? [PushKind.FCM] : [])] };
    const devices = await this.prisma.pushSubscription.count({ where: { userId, kind } });
    if (devices === 0) throw new ConflictException('Turn on notifications on this device first');
    this.notify([userId], { title: 'Saathi test notification', body: 'Notifications work on this device.', url: 'settings', tag: 'push-test' });
    return { devices };
  }

  // The endpoint is unique, so a device that changes hands moves to the caller.
  async register(userId: string, dto: RegisterPushDto) {
    const data = { userId, kind: dto.kind, p256dh: dto.p256dh ?? null, auth: dto.auth ?? null };
    await this.prisma.$transaction(async (tx) => {
      await tx.pushSubscription.upsert({
        where: { endpoint: dto.endpoint },
        create: { ...data, endpoint: dto.endpoint },
        update: { ...data, lastSeenAt: new Date() },
      });
      const extra = await tx.pushSubscription.findMany({
        where: { userId },
        orderBy: { lastSeenAt: 'desc' },
        skip: MAX_DEVICES_PER_USER,
        select: { id: true },
      });
      if (extra.length > 0) await tx.pushSubscription.deleteMany({ where: { id: { in: extra.map((row) => row.id) } } });
    });
  }

  async remove(userId: string, endpoint: string) {
    await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  }
}
