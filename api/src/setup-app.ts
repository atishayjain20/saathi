import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';

// Shared by main.ts and the e2e tests so both run with the same security setup.
export function setupApp(app: INestApplication) {
  // The API sits behind Caddy; trust its one hop so per-IP throttling sees the real client IP.
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.use(helmet());
  app.enableCors({ origin: app.get(ConfigService).getOrThrow<string>('WEB_ORIGIN') });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
}
