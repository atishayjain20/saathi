#!/usr/bin/env bash
# Runs on the VM, from the directory that holds docker-compose.prod.yml.
# Deploys one API image tag: backup, migrate, start, health check, and an automatic rollback if the health check fails.
#   ./deploy.sh <image-tag>        e.g. the git commit SHA that CI pushed to GHCR
set -euo pipefail
cd "$(dirname "$0")"
NEW_TAG="${1:?usage: ./deploy.sh <image-tag>}"
source ./common.sh
OLD_TAG="$PREVIOUS_TAG"
HEALTH_URL="${HEALTH_URL:-https://$(sed -n 's/^API_DOMAIN=//p' .env.production)/health}"

health_ok() { # up to 3 minutes: the first deploy also waits for Caddy to get its HTTPS certificate
  for _ in $(seq 1 36); do
    # shellcheck disable=SC2086 # CURL_OPTS is only used by the local test (-k for the self-signed certificate)
    body=$(curl -fsS --max-time 5 ${CURL_OPTS:-} "$HEALTH_URL" 2> /dev/null || true)
    if [[ "$body" == *'"status":"ok"'* ]]; then return 0; fi
    sleep 5
  done
  return 1
}

echo "==> Deploying $NEW_TAG (currently: ${OLD_TAG:-nothing})"
export API_TAG="$NEW_TAG"
"${DC[@]}" pull api
"${DC[@]}" build --quiet backup
"${DC[@]}" up -d --wait postgres

echo "==> Backup before the migration (the one thing a rollback cannot undo)"
"${DC[@]}" run --rm --no-deps backup once

echo "==> Migrations (the running API is untouched if this fails)"
"${DC[@]}" run --rm migrate

echo "==> Starting the new version"
if "${DC[@]}" up -d --wait --wait-timeout 180 --remove-orphans \
  && "${DC[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile \
  && health_ok; then
  echo "API_TAG=$NEW_TAG" > .deployed.env
  echo "==> Healthy: $NEW_TAG is live (previous: ${OLD_TAG:-none})"
  exit 0
fi

echo "==> HEALTH CHECK FAILED for $NEW_TAG" >&2
"${DC[@]}" logs --tail 40 api >&2 || true
if [ -z "$OLD_TAG" ]; then
  echo "No previous version to go back to. Fix the problem and run ./deploy.sh again." >&2
  exit 1
fi
echo "==> Rolling back to $OLD_TAG (database migrations are not undone: they must stay compatible with the old version)" >&2
# --no-deps: do not run the migration step again with the old image.
API_TAG="$OLD_TAG" "${DC[@]}" up -d --no-deps --wait --wait-timeout 120 api
if health_ok; then echo "==> Rolled back: $OLD_TAG is live again." >&2; else echo "==> ROLLBACK ALSO UNHEALTHY. Check: docker compose logs api" >&2; fi
exit 1
