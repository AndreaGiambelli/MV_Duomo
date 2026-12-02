#!/bin/bash
# Gives the three module backend roles a password in the LOCAL Supabase only,
# and writes the local Hyperdrive connection strings for wrangler pages dev:
#
#   source scripts/local-env/env.sh
#   scripts/local-env/provision-local-roles.sh
#   source .env.hyperdrive.local        # then: wrangler pages dev
#
# Random development passwords, generated here, never printed. They go to
# the local database and to .env.hyperdrive.local (ignored by git, mode 600).
# Refuses anything but the local database container. Run again after
# "supabase db reset" (the roles come back without a password).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CONTAINER=supabase_db_mv-duomo
OUT="$ROOT/.env.hyperdrive.local"
docker inspect "$CONTAINER" >/dev/null 2>&1 || { echo "local Supabase not running (supabase start)"; exit 1; }

umask 077
: > "$OUT"
for module in participation contributions research_analytics; do
  role="mv_${module}_backend"
  password="$(openssl rand -base64 27 | tr -dc 'A-Za-z0-9' | head -c 32)"
  docker exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres \
    -v role="$role" -v password="$password" <<'SQL' >/dev/null
alter role :"role" password :'password';
SQL
  binding="HYPERDRIVE_$(echo "$module" | tr '[:lower:]' '[:upper:]')"
  echo "export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding}=postgresql://${role}:${password}@127.0.0.1:54322/postgres" >> "$OUT"
done
echo "local passwords set for 3 roles; connection strings in .env.hyperdrive.local (not printed)"
