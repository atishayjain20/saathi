// shortcut: only the console sender exists; MSG91 plugs in here (a second SmsSender) before public launch.
export abstract class SmsSender {
  abstract sendOtp(phone: string, code: string): Promise<void>;
}
