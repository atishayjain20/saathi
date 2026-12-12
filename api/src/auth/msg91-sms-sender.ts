import { Injectable, Logger } from '@nestjs/common';
import { SmsSender } from './sms-sender';

// MSG91 "Send SMS" (Flow) API, v5: https://docs.msg91.com/sms/send-sms.openapi.yml
// POST /api/v5/flow with the account key in the `authkey` header. The template (DLT-approved) is named by template_id,
// and each recipient carries its mobile number (country code first, no plus) plus one value per template variable.
const ENDPOINT = 'https://control.msg91.com/api/v5/flow';
const DEFAULT_TIMEOUT_MS = 10_000;

export interface Msg91Options {
  authKey: string;
  templateId: string;
  // Name of the template variable that holds the code, as written in the template (##OTP##).
  otpVar: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

@Injectable()
export class Msg91SmsSender extends SmsSender {
  private readonly logger = new Logger('SMS');

  constructor(private readonly options: Msg91Options) {
    super();
  }

  // Throws on any failure. Never puts the code, the auth key or the phone number in a log line or an error.
  async sendOtp(phone: string, code: string) {
    const { authKey, templateId, otpVar, timeoutMs = DEFAULT_TIMEOUT_MS, fetch: doFetch = fetch } = this.options;

    let response: Response;
    try {
      response = await doFetch(ENDPOINT, {
        method: 'POST',
        headers: { authkey: authKey, accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ template_id: templateId, short_url: '0', recipients: [{ mobiles: phone.replace(/^\+/, ''), [otpVar]: code }] }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError';
      this.logger.error(timedOut ? `MSG91 did not answer within ${timeoutMs} ms` : 'MSG91 request failed (network error)');
      throw new Error(timedOut ? 'MSG91 timed out' : 'MSG91 request failed');
    }

    // MSG91 can answer 200 with type "error", so the body counts as well as the status.
    const body = (await response.json().catch(() => ({}))) as { type?: string; message?: string };
    if (!response.ok || body.type === 'error') {
      this.logger.error(`MSG91 refused the SMS: HTTP ${response.status}, ${body.type ?? 'no type'}: ${String(body.message ?? '').slice(0, 200)}`);
      throw new Error(`MSG91 refused the SMS (HTTP ${response.status})`);
    }
    // For a successful send, message is MSG91's request id.
    this.logger.log(`MSG91 accepted the SMS, request id ${body.message}`);
  }
}
