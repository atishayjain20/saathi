import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createPrivateKey } from 'node:crypto';
import type { PushPayload } from './push.service';

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

// 'gone' means the registration token is dead and its row should be deleted.
export type FcmResult = 'sent' | 'gone' | 'failed';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TIMEOUT_MS = 8_000;
const TOKEN_LIFETIME_SECONDS = 3_600;
const REFRESH_MARGIN_MS = 60_000;
// Must match the channel the Android app creates (web/src/push.ts).
const CHANNEL_ID = 'saathi';

// Reads the key file Google gives out (one-line JSON). Returns null when it is not usable; never echoes the value.
export function parseServiceAccount(value: string): ServiceAccount | null {
  try {
    const { project_id, client_email, private_key } = JSON.parse(value) as Partial<ServiceAccount>;
    if (typeof project_id !== 'string' || !project_id || typeof client_email !== 'string' || !client_email || typeof private_key !== 'string') return null;
    createPrivateKey(private_key);
    return { project_id, client_email, private_key };
  } catch {
    return null;
  }
}

interface FcmError {
  error?: { status?: string; details?: { errorCode?: string; fieldViolations?: { field?: string }[] }[] };
}

// FCM HTTP v1 with plain fetch. The service account signs a JWT, Google swaps it for an access token (cached), and the token authorizes each send.
export class FcmSender {
  private readonly logger = new Logger(FcmSender.name);
  private readonly jwt = new JwtService();
  private cached?: { value: string; refreshAt: number };

  constructor(private readonly account: ServiceAccount) {}

  // Never throws. Push is best effort and a failure is only logged (status and error code, never tokens or message text).
  async send(token: string, push: PushPayload): Promise<FcmResult> {
    try {
      const response = await fetch(`https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${await this.accessToken()}` },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: push.title, body: push.body },
            data: { url: push.url },
            android: { priority: 'HIGH', ttl: '86400s', notification: { tag: push.tag, channel_id: CHANNEL_ID } },
          },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return 'sent';
      if (response.status === 401) this.cached = undefined;
      const { error } = (await response.json().catch(() => ({}))) as FcmError;
      const details = error?.details ?? [];
      this.logger.warn(`FCM answered ${response.status} ${details.find((d) => d.errorCode)?.errorCode ?? error?.status ?? ''}`.trim());
      // A plain 400 INVALID_ARGUMENT can be our payload, so only an error that names the token deletes it.
      const badToken = response.status === 400 && details.some((d) => d.fieldViolations?.some((v) => v.field === 'message.token'));
      return response.status === 404 || details.some((d) => d.errorCode === 'UNREGISTERED') || badToken ? 'gone' : 'failed';
    } catch (error) {
      this.logger.warn(`FCM send failed: ${error instanceof Error ? error.name : 'unknown error'}`);
      return 'failed';
    }
  }

  // shortcut: sends that start together each fetch a token when the cache is empty; fine at this volume, share one pending request if it grows.
  private async accessToken() {
    if (this.cached && Date.now() < this.cached.refreshAt) return this.cached.value;
    const { client_email, private_key } = this.account;
    const assertion = this.jwt.sign({ iss: client_email, scope: SCOPE, aud: TOKEN_URL }, { algorithm: 'RS256', privateKey: private_key, expiresIn: TOKEN_LIFETIME_SECONDS });
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const { error } = (await response.json().catch(() => ({}))) as { error?: unknown };
      throw new Error(`FCM sign-in answered ${response.status}${typeof error === 'string' ? ` ${error}` : ''}`);
    }
    const { access_token, expires_in } = (await response.json()) as { access_token: string; expires_in: number };
    this.cached = { value: access_token, refreshAt: Date.now() + expires_in * 1000 - REFRESH_MARGIN_MS };
    return access_token;
  }
}
