// Three implementations: ConsoleSmsSender (dev), Msg91SmsSender (Flow API, needs a DLT template) and Msg91WidgetSmsSender (OTP widget).
// auth.module.ts picks one from SMS_PROVIDER.
export abstract class SmsSender {
  // Normal senders send the code they are given. A sender whose provider makes and checks the code itself (OTP widget) ignores `code`,
  // returns the provider's request id, and also implements verifyOtp: OtpService then stores the request id instead of a code hash.
  abstract sendOtp(phone: string, code: string): Promise<string | void>;
  verifyOtp?(requestId: string, code: string): Promise<boolean>;
}
