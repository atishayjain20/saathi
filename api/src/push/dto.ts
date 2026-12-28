import { IsIn, IsString, MaxLength, ValidationArguments, ValidateBy } from 'class-validator';

// Web Push endpoints are URLs the server will POST to, so only the real push services are accepted (no internal hosts).
const WEB_PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
const MAX_ENDPOINT = 1000;
const MAX_KEY = 200;
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
const FCM_TOKEN = /^[\w:-]{20,1000}$/;

export function isWebPushEndpoint(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.port === '' && WEB_PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

// The rules depend on `kind`, so each is one validator that reads it (a ValidateIf would switch off the whole property).
const kindOf = (args: ValidationArguments) => (args.object as { kind?: string }).kind;
const rule = (name: string, message: string, check: (value: unknown, kind: string | undefined) => boolean) =>
  ValidateBy({ name, validator: { validate: (value, args) => check(value, kindOf(args!)), defaultMessage: () => message } });

const IsPushEndpoint = () =>
  rule('isPushEndpoint', 'endpoint must be a push service https URL (WEB) or a registration token (FCM)', (value, kind) => {
    if (typeof value !== 'string' || value.length > MAX_ENDPOINT) return false;
    return kind === 'WEB' ? isWebPushEndpoint(value) : kind === 'FCM' && FCM_TOKEN.test(value);
  });

// Required base64url for WEB, absent for FCM. With an unknown kind the kind error is the one to report.
const IsPushKey = () =>
  rule('isPushKey', 'must be base64url (WEB) and absent for FCM', (value, kind) => {
    if (kind === 'FCM') return value === undefined;
    if (kind !== 'WEB') return true;
    return typeof value === 'string' && value.length <= MAX_KEY && BASE64URL.test(value);
  });

export class RegisterPushDto {
  @IsIn(['WEB', 'FCM'])
  kind: 'WEB' | 'FCM';

  @IsPushEndpoint()
  endpoint: string;

  @IsPushKey()
  p256dh?: string;

  @IsPushKey()
  auth?: string;
}

export class UnregisterPushDto {
  @IsString()
  @MaxLength(MAX_ENDPOINT)
  endpoint: string;
}
