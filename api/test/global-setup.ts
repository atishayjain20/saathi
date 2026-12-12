import { execSync } from 'node:child_process';

// Brings the saathi_test schema up to date once per run.
export default function globalSetup() {
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: 'postgresql://saathi:saathi@localhost:5433/saathi_test' },
  });
}
