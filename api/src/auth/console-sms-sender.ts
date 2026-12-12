import { Injectable, Logger } from '@nestjs/common';
import { SmsSender } from './sms-sender';

// Dev only: the one place a plain OTP is allowed to reach the logs.
@Injectable()
export class ConsoleSmsSender extends SmsSender {
  private readonly logger = new Logger('SMS');

  async sendOtp(phone: string, code: string) {
    this.logger.log(`OTP for ${phone}: ${code}`);
  }
}
