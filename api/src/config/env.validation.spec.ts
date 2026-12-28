import { validateEnv } from './env.validation';

const valid = {
  NODE_ENV: 'development',
  PORT: '3000',
  DATABASE_URL: 'postgresql://u:p@localhost:5433/db',
  JWT_SECRET: 'x'.repeat(32),
  PHONE_HASH_SECRET: 'y'.repeat(32),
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

  it('requires PHONE_HASH_SECRET of at least 32 characters', () => {
    expect(() => validateEnv({ ...valid, PHONE_HASH_SECRET: undefined })).toThrow(/PHONE_HASH_SECRET/);
    expect(() => validateEnv({ ...valid, PHONE_HASH_SECRET: 'short' })).toThrow(/PHONE_HASH_SECRET/);
  });

  it('accepts ADMIN_PHONES as a comma-separated list of +91 numbers, or nothing', () => {
    expect(() => validateEnv({ ...valid, ADMIN_PHONES: '+919876543210' })).not.toThrow();
    expect(() => validateEnv({ ...valid, ADMIN_PHONES: '+919876543210,+919123456789' })).not.toThrow();
    expect(() => validateEnv({ ...valid, ADMIN_PHONES: '' })).not.toThrow();
  });

  it('rejects an ADMIN_PHONES entry that is not a valid +91 number', () => {
    expect(() => validateEnv({ ...valid, ADMIN_PHONES: '+919876543210,98765' })).toThrow(/ADMIN_PHONES/);
    expect(() => validateEnv({ ...valid, ADMIN_PHONES: '9876543210' })).toThrow(/ADMIN_PHONES/);
  });

  describe('review login (store review only)', () => {
    const review = { REVIEW_LOGIN_PHONE: '+919000000001', REVIEW_LOGIN_CODE: '246810' }; // test fixtures, not real values

    it('accepts a valid pair, or neither (also empty)', () => {
      expect(() => validateEnv({ ...valid, ...review })).not.toThrow();
      expect(() => validateEnv({ ...valid, ...review, NODE_ENV: 'production', SMS_PROVIDER: 'msg91widget', MSG91_AUTH_KEY: 'k', MSG91_WIDGET_ID: 'w' })).not.toThrow();
      expect(() => validateEnv(valid)).not.toThrow();
      expect(() => validateEnv({ ...valid, REVIEW_LOGIN_PHONE: '', REVIEW_LOGIN_CODE: '' })).not.toThrow();
    });

    it('rejects a bad phone', () => {
      expect(() => validateEnv({ ...valid, ...review, REVIEW_LOGIN_PHONE: '9000000001' })).toThrow(/REVIEW_LOGIN_PHONE/);
      expect(() => validateEnv({ ...valid, ...review, REVIEW_LOGIN_PHONE: '+915000000001' })).toThrow(/REVIEW_LOGIN_PHONE/);
    });

    it('rejects a code that is not exactly 6 digits', () => {
      for (const code of ['12345', '1234567', '12345a', '12 456']) {
        expect(() => validateEnv({ ...valid, ...review, REVIEW_LOGIN_CODE: code })).toThrow(/REVIEW_LOGIN_CODE/);
      }
    });

    it('rejects only one of the two being set, so a half-set config is not silently off', () => {
      expect(() => validateEnv({ ...valid, REVIEW_LOGIN_PHONE: review.REVIEW_LOGIN_PHONE })).toThrow(/REVIEW_LOGIN_CODE/);
      expect(() => validateEnv({ ...valid, REVIEW_LOGIN_CODE: review.REVIEW_LOGIN_CODE })).toThrow(/REVIEW_LOGIN_PHONE/);
    });

    it('rejects a review phone that is also an admin phone, and does not print the code', () => {
      const clash = { ...valid, ...review, ADMIN_PHONES: `+919876543210, ${review.REVIEW_LOGIN_PHONE}` };
      expect(() => validateEnv(clash)).toThrow(/REVIEW_LOGIN_PHONE.*ADMIN_PHONES/);
      expect(() => validateEnv(clash)).not.toThrow(new RegExp(review.REVIEW_LOGIN_CODE));
      expect(() => validateEnv({ ...valid, ...review, ADMIN_PHONES: '+919876543210' })).not.toThrow();
    });
  });

  it('accepts no Gemini settings, or a key with a model name', () => {
    expect(() => validateEnv(valid)).not.toThrow();
    expect(() => validateEnv({ ...valid, GEMINI_API_KEY: '', GEMINI_MODEL: '' })).not.toThrow();
    expect(() => validateEnv({ ...valid, GEMINI_API_KEY: 'k', GEMINI_MODEL: 'gemini-3.5-flash-lite' })).not.toThrow();
  });

  it('rejects a GEMINI_MODEL that could change the request path', () => {
    expect(() => validateEnv({ ...valid, GEMINI_MODEL: 'a b/../c' })).toThrow(/GEMINI_MODEL/);
  });

  describe('SMS provider msg91', () => {
    const msg91 = { ...valid, SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'key', MSG91_OTP_TEMPLATE_ID: 'tpl-1' };

    it('accepts msg91 with its auth key and template id, also in production, with or without a variable name', () => {
      expect(() => validateEnv(msg91)).not.toThrow();
      expect(() => validateEnv({ ...msg91, NODE_ENV: 'production' })).not.toThrow();
      expect(() => validateEnv({ ...msg91, MSG91_OTP_VAR: 'VAR1' })).not.toThrow();
    });

    it('names every missing MSG91 value', () => {
      expect(() => validateEnv({ ...valid, SMS_PROVIDER: 'msg91' })).toThrow(/MSG91_AUTH_KEY[\s\S]*MSG91_OTP_TEMPLATE_ID/);
      expect(() => validateEnv({ ...msg91, MSG91_AUTH_KEY: '' })).toThrow(/MSG91_AUTH_KEY/);
      expect(() => validateEnv({ ...msg91, MSG91_OTP_TEMPLATE_ID: '' })).toThrow(/MSG91_OTP_TEMPLATE_ID/);
    });

    it('does not ask for MSG91 values when the provider is console', () => {
      expect(() => validateEnv({ ...valid, SMS_PROVIDER: 'console' })).not.toThrow();
    });

    it('rejects a variable name that is not a plain word, and an unknown provider', () => {
      expect(() => validateEnv({ ...msg91, MSG91_OTP_VAR: 'my var' })).toThrow(/MSG91_OTP_VAR/);
      expect(() => validateEnv({ ...valid, SMS_PROVIDER: 'twilio' })).toThrow(/SMS_PROVIDER/);
    });
  });

  describe('SMS provider msg91widget', () => {
    const widget = { ...valid, SMS_PROVIDER: 'msg91widget', MSG91_AUTH_KEY: 'key', MSG91_WIDGET_ID: 'widget-1' };

    it('accepts msg91widget with its auth key and widget id, also in production', () => {
      expect(() => validateEnv(widget)).not.toThrow();
      expect(() => validateEnv({ ...widget, NODE_ENV: 'production' })).not.toThrow();
    });

    it('names every missing MSG91 widget value, and does not ask for a template id', () => {
      expect(() => validateEnv({ ...valid, SMS_PROVIDER: 'msg91widget' })).toThrow(/MSG91_AUTH_KEY[\s\S]*MSG91_WIDGET_ID/);
      expect(() => validateEnv({ ...widget, MSG91_AUTH_KEY: '' })).toThrow(/MSG91_AUTH_KEY/);
      expect(() => validateEnv({ ...widget, MSG91_WIDGET_ID: '' })).toThrow(/MSG91_WIDGET_ID/);
      expect(() => validateEnv({ ...widget, MSG91_OTP_TEMPLATE_ID: undefined })).not.toThrow();
    });

    it('does not ask for the widget id with the flow provider', () => {
      expect(() => validateEnv({ ...valid, SMS_PROVIDER: 'msg91', MSG91_AUTH_KEY: 'key', MSG91_OTP_TEMPLATE_ID: 'tpl-1' })).not.toThrow();
    });
  });

  it('refuses to boot in production with the console SMS sender', () => {
    expect(() => validateEnv({ ...valid, NODE_ENV: 'production' })).toThrow(/SMS_PROVIDER.*console.*production/);
  });
});
