// Two implementations: ConsoleSmsSender (dev) and Msg91SmsSender (production). auth.module.ts picks one from SMS_PROVIDER.
export abstract class SmsSender {
  abstract sendOtp(phone: string, code: string): Promise<void>;
}
