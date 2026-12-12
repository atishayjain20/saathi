# shellcheck shell=bash
# Sourced by deploy.sh and restore.sh. Run from the directory that holds docker-compose.prod.yml.
[ -f .env.production ] || { echo "Missing .env.production (copy .env.production.example and fill it in)." >&2; exit 1; }
touch .deployed.env
# Shell variables (API_TAG=... ./deploy.sh) win over the env files. "none" only keeps compose from failing on commands
# that do not start the API, such as the first database restore.
PREVIOUS_TAG=$(sed -n 's/^API_TAG=//p' .deployed.env)
export API_TAG="${API_TAG:-${PREVIOUS_TAG:-none}}"
# COMPOSE_FILE and COMPOSE_PROJECT_NAME are read by docker compose itself; only the local test (test/smoke.sh) changes them.
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
# shellcheck disable=SC2034 # used by deploy.sh and restore.sh
DC=(docker compose --env-file .env.production --env-file .deployed.env)
