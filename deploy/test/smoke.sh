#!/usr/bin/env bash
# Local proof of the production stack on throwaway values. Needs Docker and Node. Run from anywhere:  deploy/test/smoke.sh
# Uses its own project name, ports 15000/18080/18443, a temp folder and a throwaway MinIO. It never touches the dev
# compose project (Postgres 5433, MinIO 9000), the dev databases, or any real cloud service.
# What it proves: image build, deploy.sh (pull, backup, migrate, start, health), HTTPS through Caddy, one OTP request,
# security headers, Socket.IO over WebSocket, automatic rollback of a broken release, nightly-backup and restore,
# and the R2 signed-upload check (r2-check.js) against MinIO.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
REGISTRY=localhost:15000
export COMPOSE_PROJECT_NAME=saathi-localtest
export COMPOSE_FILE=docker-compose.prod.yml:test/docker-compose.localtest.yml
export CURL_OPTS=-k HEALTH_URL=https://localhost:18443/health
BASE=https://localhost:18443

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
fail() { echo "SMOKE TEST FAILED: $*" >&2; exit 1; }
# "none" only keeps compose from failing on interpolation before the first deploy (deploy.sh does the same).
dc() { (cd "$WORK" && tag=$(sed -n 's/^API_TAG=//p' .deployed.env) && API_TAG="${tag:-none}" docker compose --env-file .env.production --env-file .deployed.env "$@"); }
cleanup() {
  [ -z "${KEEP:-}" ] || { echo "KEEP set: stack left running in $WORK (project $COMPOSE_PROJECT_NAME)"; return; }
  step "Teardown"
  dc down -v --remove-orphans 2> /dev/null || true
  docker rm -f saathi-localtest-registry > /dev/null 2>&1 || true
  docker rmi "$REGISTRY/saathi-api:good" "$REGISTRY/saathi-api:bad" saathi-backup:local > /dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step "Throwaway settings (random, used nowhere else)"
cp -R "$REPO/deploy/." "$WORK/"
rand() { openssl rand -hex 24; }
cat > "$WORK/.env.production" <<ENV
API_IMAGE=$REGISTRY/saathi-api
API_DOMAIN=localhost
ACME_EMAIL=test@example.com
HTTP_PORT=18080
HTTPS_PORT=18443
POSTGRES_PASSWORD=$(rand)
JWT_SECRET=$(rand)
PHONE_HASH_SECRET=$(rand)
WEB_ORIGIN=https://web.example.test
ADMIN_PHONES=+919812345670
SMS_PROVIDER=console
S3_ENDPOINT=http://minio:9000
S3_REGION=auto
S3_ACCESS_KEY_ID=localtest
S3_SECRET_ACCESS_KEY=$(rand)
S3_BUCKET=saathi-private
BACKUP_S3_ENDPOINT=http://minio:9000
BACKUP_S3_BUCKET=saathi-backups
BACKUP_S3_ACCESS_KEY_ID=localtest
BACKUP_S3_SECRET_ACCESS_KEY=\${S3_SECRET_ACCESS_KEY}
ENV
# MinIO has one root user, so the backup credentials are the same pair here (R2 uses two tokens).
sed -i.bak 's/^BACKUP_S3_SECRET_ACCESS_KEY=.*/BACKUP_S3_SECRET_ACCESS_KEY='"$(sed -n 's/^S3_SECRET_ACCESS_KEY=//p' "$WORK/.env.production")"'/' "$WORK/.env.production"
rm "$WORK/.env.production.bak"
touch "$WORK/.deployed.env"
dc config -q || fail "compose config"

step "Local registry, good image and a broken image"
docker run -d --name saathi-localtest-registry -p 127.0.0.1:15000:5000 registry:2 > /dev/null
docker build -q -t "$REGISTRY/saathi-api:good" "$REPO/api" > /dev/null
printf 'FROM %s/saathi-api:good\nCMD ["node","-e","setTimeout(()=>{},1e9)"]\n' "$REGISTRY" | docker build -q -t "$REGISTRY/saathi-api:bad" - > /dev/null
docker push -q "$REGISTRY/saathi-api:good" > /dev/null
docker push -q "$REGISTRY/saathi-api:bad" > /dev/null
dc up -d --wait minio

step "deploy.sh good (first deploy)"
"$WORK/deploy.sh" good
[ "$(cat "$WORK/.deployed.env")" = "API_TAG=good" ] || fail ".deployed.env"

step "Exposure and log rotation: only Caddy publishes ports"
ports=$(dc ps --format '{{.Service}} {{.Ports}}')
echo "$ports"
grep -qE '^(postgres|api|minio|backup) .*->' <<< "$ports" && fail "a non-Caddy service publishes a port"
docker inspect -f '{{.Name}} {{.HostConfig.LogConfig.Config}}' "$(dc ps -q postgres)" "$(dc ps -q api)" "$(dc ps -q caddy)"

step "Health, security headers, one OTP request"
curl -fsSk "$BASE/health"; echo
headers=$(curl -sIk "$BASE/health")
echo "$headers" | grep -iE '^(strict-transport-security|x-content-type-options|x-frame-options|referrer-policy)'
[ "$(grep -ic '^strict-transport-security' <<< "$headers")" = 1 ] || fail "HSTS header missing or duplicated"
grep -qi '^server:' <<< "$headers" && fail "Server header should be removed"
status=$(curl -sk -o /dev/null -w '%{http_code}' -X POST "$BASE/auth/otp/request" -H 'content-type: application/json' -d '{"phone":"+919812345679"}')
[ "$status" = 204 ] || fail "otp/request returned $status"
echo "otp/request -> $status"
[ "$(curl -sk -o /dev/null -w '%{http_code}' "http://localhost:18080/health")" = 308 ] || fail "HTTP should redirect to HTTPS"
echo "http -> https redirect OK"
code=$(dc logs api 2>&1 | sed -n 's/.*OTP for +919812345679: \([0-9]*\).*/\1/p' | tail -1)
token=$(curl -sk -X POST "$BASE/auth/otp/verify" -H 'content-type: application/json' -d "{\"phone\":\"+919812345679\",\"code\":\"$code\",\"acceptTerms\":true}" | node -p 'JSON.parse(require("fs").readFileSync(0)).accessToken')
[ -n "$token" ] && [ "$token" != undefined ] || fail "login failed"
echo "login with the OTP from the log -> access token received"

step "Socket.IO namespace /chat over WebSocket through Caddy"
NODE_PATH="$REPO/api/node_modules" TOKEN="$token" BASE="$BASE" node -e '
const { io } = require("socket.io-client");
const s = io(process.env.BASE + "/chat", { auth: { token: process.env.TOKEN }, transports: ["websocket"], reconnection: false, rejectUnauthorized: false }); // Caddy test certificate
const done = (ok, msg) => { console.log(msg); process.exit(ok ? 0 : 1); };
s.on("connect", () => done(s.io.engine.transport.name === "websocket", "connected, transport " + s.io.engine.transport.name));
s.on("connect_error", (e) => done(false, "connect_error " + e.message));
setTimeout(() => done(false, "timeout"), 10000);
' || fail "websocket"

step "Backup, then restore test"
dc exec -T postgres psql -U saathi -d saathi -c "SELECT count(*) AS users FROM \"User\""
dc run --rm --no-deps backup once
dc run --rm --no-deps backup list
"$WORK/restore.sh" latest

step "Live restore replaces the database with the backup (a table made after the backup must disappear)"
dc run --rm --no-deps backup once
dc exec -T postgres psql -U saathi -d saathi -c "CREATE TABLE made_after_backup (x int)"
echo RESTORE | "$WORK/restore.sh" --live latest
[ "$(dc exec -T postgres psql -U saathi -d saathi -Atc "SELECT to_regclass('made_after_backup') IS NULL")" = t ] || fail "live restore kept data made after the backup"
curl -fsSk "$BASE/health"; echo

step "R2 signed-upload check (against MinIO here)"
dc run --rm --no-deps -T api node - < "$WORK/r2-check.js"

step "Backup retention: a copy older than 7 days is deleted, a newer one stays"
dc run --rm --no-deps --entrypoint sh backup -c '
  export AWS_ACCESS_KEY_ID=$BACKUP_S3_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$BACKUP_S3_SECRET_ACCESS_KEY AWS_DEFAULT_REGION=auto
  echo old > /tmp/o; echo new > /tmp/n
  aws --endpoint-url $BACKUP_S3_ENDPOINT s3 cp --only-show-errors /tmp/o s3://$BACKUP_S3_BUCKET/db/saathi-20200101T000000Z.dump
  aws --endpoint-url $BACKUP_S3_ENDPOINT s3 cp --only-show-errors /tmp/n s3://$BACKUP_S3_BUCKET/db/saathi-20990101T000000Z.dump'
dc run --rm --no-deps backup once
listing=$(dc run --rm --no-deps backup list)
echo "$listing"
grep -q 20200101T000000Z <<< "$listing" && fail "old backup was not deleted"
grep -q 20990101T000000Z <<< "$listing" || fail "newer backup was deleted"
dc run --rm --no-deps --entrypoint sh backup -c '
  export AWS_ACCESS_KEY_ID=$BACKUP_S3_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$BACKUP_S3_SECRET_ACCESS_KEY AWS_DEFAULT_REGION=auto
  aws --endpoint-url $BACKUP_S3_ENDPOINT s3 rm --only-show-errors s3://$BACKUP_S3_BUCKET/db/saathi-20990101T000000Z.dump'

step "deploy.sh bad: the broken release must roll back automatically"
if "$WORK/deploy.sh" bad; then fail "a broken release was reported as deployed"; fi
curl -fsSk "$BASE/health"; echo
[ "$(cat "$WORK/.deployed.env")" = "API_TAG=good" ] || fail ".deployed.env changed by a failed deploy"
dc ps api --format '{{.Image}} {{.Health}}'
[[ "$(dc ps api --format '{{.Image}}')" == *:good ]] || fail "api is not running the good image after rollback"

step "SMOKE TEST PASSED"
