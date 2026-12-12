import { validateEnv } from './env.validation';

const valid = {
  NODE_ENV: 'development',
  PORT: '3000',
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  JWT_SECRET: 'x'.repeat(32),
  WEB_ORIGIN: 'http://localhost:5173',
  SMS_PROVIDER: 'console',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
  S3_BUCKET: 'bucket',
};

describe('validateEnv', () => {
  it('accepts a complete development config', () => {
    expect(() => validateEnv(valid)).not.toThrow();
  });

  it('names every missing variable', () => {
    expect(() => validateEnv({ NODE_ENV: 'development' })).toThrow(/DATABASE_URL[\s\S]*JWT_SECRET/);
  });

  it('refuses to boot in production with the console SMS sender', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(/SMS_PROVIDER.*console.*production/);
  });
});
