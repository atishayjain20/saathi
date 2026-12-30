import { plainToInstance } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString, IsUrl, Matches, MinLength, ValidateIf, validateSync } from 'class-validator';
import { parseServiceAccount } from '../push/fcm';

class EnvVars {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: string;

  @IsNotEmpty()
  PORT: string;

  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  @MinLength(32)
  JWT_SECRET: string;

  // Keys the phone hash that keeps a banned number banned after the account is deleted. Never change it once live.
  @MinLength(32)
  PHONE_HASH_SECRET: string;

  @IsUrl({ require_tld: false })
  WEB_ORIGIN: string;

  @IsIn(['console', 'msg91', 'msg91widget'])
  SMS_PROVIDER: string;

  // For SMS_PROVIDER=msg91 and msg91widget. Values come from the MSG91 dashboard (auth key; for msg91, the template id of the DLT-approved OTP template).
  @ValidateIf((env) => env.SMS_PROVIDER === 'msg91' || env.SMS_PROVIDER === 'msg91widget')
  @IsNotEmpty()
  MSG91_AUTH_KEY?: string;

  // Only for SMS_PROVIDER=msg91widget: the id of the OTP widget (captcha off) in the MSG91 dashboard.
  @ValidateIf((env) => env.SMS_PROVIDER === 'msg91widget')
  @IsNotEmpty()
  MSG91_WIDGET_ID?: string;

  @ValidateIf((env) => env.SMS_PROVIDER === 'msg91')
  @IsNotEmpty()
  MSG91_OTP_TEMPLATE_ID?: string;

  // Name of the template variable that receives the code. Optional, default OTP.
  @ValidateIf((env) => env.MSG91_OTP_VAR)
  @Matches(/^\w+$/, { message: 'MSG91_OTP_VAR must be a plain variable name such as OTP or VAR1' })
  MSG91_OTP_VAR?: string;

  // Comma-separated +91 numbers. Whoever logs in with one of these is an admin.
  @ValidateIf((env) => env.ADMIN_PHONES)
  @Matches(/^\+91[6-9]\d{9}(\s*,\s*\+91[6-9]\d{9})*$/, { message: 'ADMIN_PHONES must be comma-separated +91 numbers' })
  ADMIN_PHONES?: string;

  // Temporary, for store review only: for this one phone the code is REVIEW_LOGIN_CODE and no SMS is sent. Set both or neither; remove after review.
  @ValidateIf((env) => env.REVIEW_LOGIN_PHONE || env.REVIEW_LOGIN_CODE)
  @Matches(/^\+91[6-9]\d{9}$/, { message: 'REVIEW_LOGIN_PHONE must be one +91 number, and REVIEW_LOGIN_CODE must be set too' })
  REVIEW_LOGIN_PHONE?: string;

  @ValidateIf((env) => env.REVIEW_LOGIN_PHONE || env.REVIEW_LOGIN_CODE)
  @Matches(/^\d{6}$/, { message: 'REVIEW_LOGIN_CODE must be exactly 6 digits, and REVIEW_LOGIN_PHONE must be set too' })
  REVIEW_LOGIN_CODE?: string;

  // Optional. The RailRadar API key that checks train tickets ("Same train"). Without one, production has no ticket check; development and tests use a fake. Never log it.
  @ValidateIf((env) => env.RAILRADAR_API_KEY)
  @Matches(/^rg_\S+$/, { message: 'RAILRADAR_API_KEY must be the RailRadar key: rg_ followed by no spaces' })
  RAILRADAR_API_KEY?: string;

  // Optional. With a key, demo travellers answer through Google Gemini; without one they use the canned lines.
  @ValidateIf((env) => env.GEMINI_API_KEY)
  @IsString()
  GEMINI_API_KEY?: string;

  // Optional model name (default gemini-3.5-flash-lite). It goes into the request URL, so only plain name characters.
  @ValidateIf((env) => env.GEMINI_MODEL)
  @Matches(/^[A-Za-z0-9._-]+$/, { message: 'GEMINI_MODEL must be a plain model name such as gemini-3.5-flash-lite' })
  GEMINI_MODEL?: string;

  // Optional web push. The two keys are set together or not at all; with keys, the subject is required.
  // The subject alone is fine (render.yaml sets it before the keys exist). Never change the private key once users subscribed.
  @ValidateIf((env) => env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY)
  @Matches(/^[A-Za-z0-9_-]{87}$/, { message: 'VAPID_PUBLIC_KEY must be the 87-character base64url public key, and VAPID_PRIVATE_KEY must be set too' })
  VAPID_PUBLIC_KEY?: string;

  @ValidateIf((env) => env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY)
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'VAPID_PRIVATE_KEY must be the 43-character base64url private key, and VAPID_PUBLIC_KEY must be set too' })
  VAPID_PRIVATE_KEY?: string;

  @ValidateIf((env) => env.VAPID_SUBJECT || env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY)
  @Matches(/^(https:|mailto:)\S+$/, { message: 'VAPID_SUBJECT must start with https: or mailto: (required when the VAPID keys are set)' })
  VAPID_SUBJECT?: string;

  // Optional Android push: the Google service account key file as one line (jq -c). Checked in validateEnv, which never prints it.
  FCM_SERVICE_ACCOUNT_JSON?: string;

  // Optional, default off. While it is not "true", every live location route except the config check answers 404.
  @ValidateIf((env) => env.LIVE_LOCATION_ENABLED)
  @IsIn(['true', 'false'])
  LIVE_LOCATION_ENABLED?: string;

  @IsUrl({ require_tld: false })
  S3_ENDPOINT: string;

  @IsNotEmpty()
  S3_REGION: string;

  @IsNotEmpty()
  S3_ACCESS_KEY_ID: string;

  @IsNotEmpty()
  S3_SECRET_ACCESS_KEY: string;

  @IsNotEmpty()
  S3_BUCKET: string;
}

// Fails the boot with a list of every missing or invalid variable.
export function validateEnv(config: Record<string, unknown>) {
  const env = plainToInstance(EnvVars, config);
  const errors = validateSync(env, { skipMissingProperties: false });
  const problems = errors.map((e) => `${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`);
  if (env.NODE_ENV === 'production' && env.SMS_PROVIDER === 'console') {
    problems.push('SMS_PROVIDER: console is not allowed in production (it prints OTP codes to the logs)');
  }
  // A leaked review code must never give admin access, because admins are made on every login.
  const admins = (env.ADMIN_PHONES ?? '').split(',').map((phone) => phone.trim());
  if (env.REVIEW_LOGIN_PHONE && admins.includes(env.REVIEW_LOGIN_PHONE)) {
    problems.push('REVIEW_LOGIN_PHONE: must not be in ADMIN_PHONES');
  }
  if (env.FCM_SERVICE_ACCOUNT_JSON && !parseServiceAccount(env.FCM_SERVICE_ACCOUNT_JSON)) {
    problems.push('FCM_SERVICE_ACCOUNT_JSON: must be the service account key as one-line JSON with project_id, client_email and a valid private_key');
  }
  if (problems.length > 0) {
    throw new Error(`Invalid environment:\n${problems.join('\n')}`);
  }
  return config;
}
