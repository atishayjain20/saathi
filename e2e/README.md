# Saathi end-to-end tests

Playwright tests (Chromium, 375x812 phone viewport) that drive the real website, API, Postgres and MinIO.
One spec per flow in `tests/`; shared helpers in `helpers/`.

## Run

1. Start the local infrastructure from the repository root: `docker compose up -d` (Postgres on 5433, MinIO on 9000).
2. Install once: `cd e2e && npm install && npx playwright install chromium`.
3. `npm test`

`npm test` starts its own stack and stops it afterwards:

| Part | Where | Notes |
|---|---|---|
| API | `http://localhost:3101` | Built into `e2e/.build/api`; settings from `api/.env`, with `PORT`, `DATABASE_URL` and `WEB_ORIGIN` replaced and `NODE_ENV=test` |
| Database | `saathi_e2e` (same Postgres) | Dropped and recreated on every run, then `prisma migrate deploy` and `npm run seed` (cities) |
| Web | `http://localhost:5273` | Vite dev server with `VITE_API_URL=http://localhost:3101` |

The dev servers (API 3001, web 5173, database `saathi`) are not used and not changed.
Ports 3101 and 5273 must be free. Set `E2E_REUSE=1` to keep servers and data from an earlier run while writing tests.

## Things to know

- OTP codes are stored hashed, so tests read them from the API log (`e2e/.logs/api.log`, line `OTP for <phone>: <code>`).
- `NODE_ENV=test` switches off only the per-IP rate limit (all tests log in from 127.0.0.1). The per-phone OTP limits stay on.
- One worker, tests in file order. Every test makes its own users (random phone, unique name) and uses its own route, so tests do not depend on each other. The admin (`+919812345670`) logs in once per run.
- Users are created through the API (sign-up, profile, photo, ID upload); the admin approves IDs through the admin panel UI. The flows under test are driven through the UI.
