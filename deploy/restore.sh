#!/usr/bin/env bash
# Runs on the VM, from the directory that holds docker-compose.prod.yml. Restores a backup from R2.
#   ./restore.sh [latest|<key>]          RESTORE TEST: loads the backup into a scratch database, prints row counts, drops it.
#   ./restore.sh --live [latest|<key>]   REPLACES the live database with the backup (backs up first, stops the API meanwhile).
# <key> is a name from "docker compose ... run --rm backup list", like db/saathi-20261212T203000Z.dump
set -euo pipefail
cd "$(dirname "$0")"
LIVE=no
if [ "${1:-}" = --live ]; then LIVE=yes; shift; fi
KEY="${1:-latest}"
source ./common.sh

# </dev/null: compose "run" would otherwise swallow the typed confirmation from this script's stdin.
run_backup() { "${DC[@]}" run --rm --no-deps -T backup "$@" < /dev/null; }
psql_admin() { "${DC[@]}" exec -T postgres psql -U saathi -d postgres -v ON_ERROR_STOP=1 -q "$@"; }
load() { # load <database>: streams the backup from R2 straight into pg_restore
  run_backup fetch "$KEY" \
    | "${DC[@]}" exec -T postgres pg_restore -U saathi -d "$1" --no-owner --no-acl --exit-on-error
}
counts() { # counts <database>
  "${DC[@]}" exec -T postgres psql -U saathi -d "$1" -At -F ' ' -c \
    "SELECT 'User', count(*) FROM \"User\" UNION ALL SELECT 'Trip', count(*) FROM \"Trip\" UNION ALL SELECT 'Request', count(*) FROM \"Request\" UNION ALL SELECT 'Message', count(*) FROM \"Message\" UNION ALL SELECT 'City', count(*) FROM \"City\" UNION ALL SELECT 'migrations', count(*) FROM _prisma_migrations"
}

"${DC[@]}" up -d --wait postgres
# Resolve "latest" now: the safety backup taken below would otherwise become the newest one.
if [ "$KEY" = latest ]; then KEY=$(run_backup latest); fi

if [ "$LIVE" = no ]; then
  SCRATCH=saathi_restore_test
  psql_admin -c "DROP DATABASE IF EXISTS $SCRATCH WITH (FORCE)" -c "CREATE DATABASE $SCRATCH OWNER saathi"
  load "$SCRATCH"
  echo "Restored '$KEY' into scratch database $SCRATCH. Row counts (restored | live now):"
  paste <(counts "$SCRATCH") <(counts saathi) | awk '{printf "  %-11s %8s | %s\n", $1, $2, $4}'
  psql_admin -c "DROP DATABASE $SCRATCH WITH (FORCE)"
  echo "RESTORE TEST PASSED: the backup loads and has data. Scratch database dropped."
  exit 0
fi

read -r -p "This REPLACES the live database with '$KEY'. Users and chats made after that backup are lost. Type RESTORE to continue: " answer
[ "$answer" = RESTORE ] || { echo "Cancelled."; exit 1; }
echo "==> Safety backup of the current database first"
run_backup once # it is stored too: restore it by name if this restore was a mistake
"${DC[@]}" stop api caddy backup
psql_admin -c "DROP DATABASE saathi WITH (FORCE)" -c "CREATE DATABASE saathi OWNER saathi"
load saathi
"${DC[@]}" up -d --wait
echo "Restored. Row counts now:"; counts saathi
echo "Users who deleted their account after this backup were brought back: delete them again (privacy promise)."
