import { Injectable, Logger } from '@nestjs/common';
import { SmsSender } from './sms-sender';

// MSG91 OTP widget, used server to server (no DLT template: the widget's default setup sends the SMS). MSG91 makes and checks the code.
// Specs (OpenAPI): https://docs.msg91.com/otp-widget/send-otp-1.openapi.yml and https://docs.msg91.com/otp-widget/verify-otp.openapi.yml
// POST with the account key in the `authkey` header. The widget must have captcha and invisible OTP switched off.
//   Send OTP:   { widgetId, identifier }        identifier = number with country code, no plus (format: MSG91 SDK docs, unpkg @msg91comm/sendotp-react-native Readme)
//   Verify OTP: { widgetId, reqId, otp }
// UNVERIFIED, no live account yet: the specs only show error answers. We assume success is HTTP 200 with { type: 'success', message }, where
// message is the request id for Send OTP (docs: "reqId ... returned in the response of the Send OTP API") and a JWT for Verify OTP.
// Errors are HTTP 200 with { type: 'error', message, code } (for example code 704 "verification limit exceeded"). Check once with a real send.
const SEND_URL = 'https://api.msg91.com/api/v5/widget/sendOtp';
const VERIFY_URL = 'https://api.msg91.com/api/v5/widget/verifyOtp';
const SUCCESS_TYPE = 'success';
const DEFAULT_TIMEOUT_MS = 10_000;

export interface Msg91WidgetOptions {
  authKey: string;
  widgetId: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

interface Msg91Answer {
  status: number;
  body: { type?: string; message?: string; code?: number };
}

@Injectable()
export class Msg91WidgetSmsSender extends SmsSender {
  private readonly logger = new Logger('SMS');

  constructor(private readonly options: Msg91WidgetOptions) {
    super();
  }

  // MSG91 makes the code, so SmsSender's code argument is not taken. Returns MSG91's request id. Throws on any failure.
  async sendOtp(phone: string) {
    const answer = await this.post(SEND_URL, { identifier: phone.replace(/^\+/, '') });
    if (answer.status < 200 || answer.status >= 300 || answer.body.type !== SUCCESS_TYPE || !answer.body.message) {
      this.logger.error(`MSG91 refused the OTP: HTTP ${answer.status}, ${answer.body.type ?? 'no type'}: ${String(answer.body.message ?? '').slice(0, 200)}`);
      throw new Error(`MSG91 refused the OTP (HTTP ${answer.status})`);
    }
    this.logger.log(`MSG91 sent an OTP, request id ${answer.body.message}`);
    return answer.body.message;
  }

  // true: right code. false: MSG91 says the code is wrong, expired or used up. Throws when MSG91 cannot be reached or fails (5xx).
  async verifyOtp(requestId: string, code: string) {
    const answer = await this.post(VERIFY_URL, { reqId: requestId, otp: code });
    if (answer.status >= 500) {
      this.logger.error(`MSG91 failed while checking an OTP: HTTP ${answer.status}`);
      throw new Error(`MSG91 failed (HTTP ${answer.status})`);
    }
    const approved = answer.status >= 200 && answer.status < 300 && answer.body.type === SUCCESS_TYPE;
    // A wrong code is normal, but a bad key or widget id also lands here, so the reason must be visible in the logs.
    if (!approved) this.logger.warn(`MSG91 did not approve an OTP: HTTP ${answer.status}, ${answer.body.type ?? 'no type'}: ${String(answer.body.message ?? '').slice(0, 200)}`);
    return approved;
  }

  // Never puts the code, the auth key or the phone number in a log line or an error.
  private async post(url: string, payload: Record<string, string>): Promise<Msg91Answer> {
    const { authKey, widgetId, timeoutMs = DEFAULT_TIMEOUT_MS, fetch: doFetch = fetch } = this.options;
    let response: Response;
    try {
      response = await doFetch(url, {
        method: 'POST',
        headers: { authkey: authKey, accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ widgetId, ...payload }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const timedOut = (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError';
      this.logger.error(timedOut ? `MSG91 did not answer within ${timeoutMs} ms` : 'MSG91 request failed (network error)');
      throw new Error(timedOut ? 'MSG91 timed out' : 'MSG91 request failed');
    }
    return { status: response.status, body: (await response.json().catch(() => ({}))) as Msg91Answer['body'] };
  }
}
