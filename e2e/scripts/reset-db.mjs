// Drops and recreates the isolated e2e database. Refuses to touch any other database.
import { createRequire } from 'node:module';

const E2E_DB = 'saathi_e2e';
const require = createRequire(new URL('../../api/package.json', import.meta.url));
const { PrismaClient } = require('@prisma/client');

// Connect to the maintenance database, not to the one being dropped.
const admin = new PrismaClient({ datasources: { db: { url: 'postgresql://saathi:saathi@localhost:5433/postgres' } } });
try {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${E2E_DB} WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${E2E_DB} OWNER saathi`);
  console.log(`[e2e] database ${E2E_DB} recreated`);
} finally {
  await admin.$disconnect();
}
