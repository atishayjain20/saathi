// Points the app at the docker-compose test database and storage, whatever is in .env.
Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: '3000',
  DATABASE_URL: 'postgresql://saathi:saathi@localhost:5433/saathi_test',
  JWT_SECRET: 'e2e-jwt-secret-e2e-jwt-secret-e2e-jwt-secret',
  PHONE_HASH_SECRET: 'e2e-phone-hash-secret-e2e-phone-hash-secret',
  WEB_ORIGIN: 'http://localhost:5173',
  SMS_PROVIDER: 'console',
  ADMIN_PHONES: '+919999999999,+919999999998',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'saathi',
  S3_SECRET_ACCESS_KEY: 'saathi-secret',
  S3_BUCKET: 'saathi-private',
});
