#!/usr/bin/env bash
# Starts the API for the e2e run: fresh saathi_e2e database, own build, log file read by the tests for OTP codes.
# Never touches the dev database (saathi) or the dev servers.
set -euo pipefail
E2E_DIR="$(cd "$(dirname "$0")/.." && pwd)"
API_DIR="$E2E_DIR/../api"
LOG_DIR="$E2E_DIR/.logs"
mkdir -p "$LOG_DIR"

# Values come from api/.env; these override it. NODE_ENV=test switches off only the per-IP throttler
# (every test signs in from 127.0.0.1); per-phone OTP limits and all other rules stay on.
set -a
. "$API_DIR/.env"
set +a
export NODE_ENV=test
export PORT=3101
export DATABASE_URL=postgresql://saathi:saathi@localhost:5433/saathi_e2e
export WEB_ORIGIN=http://localhost:5273
export ADMIN_PHONES=+919812345670 # the admin the tests log in as (helpers/env.ts)
export NO_COLOR=1

cd "$API_DIR"
node "$E2E_DIR/scripts/reset-db.mjs"
npx prisma migrate deploy > "$LOG_DIR/setup.log" 2>&1
npx prisma db seed >> "$LOG_DIR/setup.log" 2>&1
# Own build output, so the dev server's dist/ is not overwritten.
npx tsc -p tsconfig.build.json --outDir "$E2E_DIR/.build/api" >> "$LOG_DIR/setup.log" 2>&1

: > "$LOG_DIR/api.log"
NODE_PATH="$API_DIR/node_modules" exec node "$E2E_DIR/.build/api/main.js" >> "$LOG_DIR/api.log" 2>&1
