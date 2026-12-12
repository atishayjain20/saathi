import { plainToInstance } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString, IsUrl, Matches, MinLength, ValidateIf, validateSync } from 'class-validator';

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

  @IsIn(['console'])
  SMS_PROVIDER: string;

  // Comma-separated +91 numbers. Whoever logs in with one of these is an admin.
  @ValidateIf((env) => env.ADMIN_PHONES)
  @Matches(/^\+91[6-9]\d{9}(\s*,\s*\+91[6-9]\d{9})*$/, { message: 'ADMIN_PHONES must be comma-separated +91 numbers' })
  ADMIN_PHONES?: string;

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
  if (problems.length > 0) {
    throw new Error(`Invalid environment:\n${problems.join('\n')}`);
  }
  return config;
}
