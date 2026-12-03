#!/bin/bash
# Migrations and the poll's administrative settings on a REMOTE Supabase
# project, without ever putting a password or a full connection string in
# the shell history, a process's arguments, a log, a file or the chat.
#
#   scripts/remote/migrate.sh staging --check     who is the target, what is pending
#   scripts/remote/migrate.sh staging --apply     apply what is pending, then declare
#                                                 the environment marker (switch OFF)
#   scripts/remote/migrate.sh staging --enable    participation.settings.operations_enabled = true
#   scripts/remote/migrate.sh staging --disable   ... = false (rollback: blocks every deployment)
#   scripts/remote/migrate.sh staging --set-backend-password
#                                                 psql's \password for mv_participation_backend
#                                                 (hashed on this Mac, never sent in clear)
#   scripts/remote/migrate.sh local --check|--apply|--enable|--disable
#                                                 the same against the local container (tests)
#
# Production is refused in this phase.
#
# Target identity: .remote-projects (ignored by git; project refs are not
# secret) says which ref is staging and which is production:
#     staging_ref=<20 lowercase letters>
#     staging_region=<e.g. eu-central-1>
#     production_ref=<20 lowercase letters>
# The script refuses a missing file, a staging ref equal to production's,
# and a database whose environment marker says otherwise; before changing
# anything it shows what it reached and asks you to type the ref again.
# The connection goes through the session pooler (user postgres.<ref>: the
# pooler can only reach that project), TLS required.
#
# Credentials: the password is typed at a hidden prompt (read -s), kept in
# this script's environment only, and handed to psql as the PGPASSWORD
# variable by name (docker run -e PGPASSWORD), never as an argument. psql
# runs from the Supabase image already on this Mac (no download, no
# install, nothing linked: no "supabase link", no .temp files).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../local-env/env.sh
source "$ROOT/scripts/local-env/env.sh"
MIGRATIONS="${MV_MIGRATIONS_DIR:-$ROOT/supabase/migrations}"
PROJECTS="${MV_REMOTE_PROJECTS:-$ROOT/.remote-projects}"
LOCAL_CONTAINER=supabase_db_mv-duomo

die() { echo "refused: $*" >&2; exit 1; }
target="${1:-}"
action="${2:-}"
case "$target" in
  staging) expected_env=staging ;;
  local) expected_env=development ;;
  production) die "production is not in this phase (docs/backend-staging-guide.md)" ;;
  *) die "usage: $0 staging|local --check|--apply|--enable|--disable|--set-backend-password" ;;
esac
case "$action" in --check | --apply | --enable | --disable | --set-backend-password) ;; *) die "unknown action '${action}'" ;; esac

# ------------------------------------------------------------- connection
if [ "$target" = local ]; then
  docker inspect "$LOCAL_CONTAINER" >/dev/null 2>&1 || die "local Supabase is not running (npm run db:start)"
  q() { docker exec -i "$LOCAL_CONTAINER" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
  qtty() { die "--set-backend-password is for remote projects (locally: scripts/local-env/provision-local-roles.sh)"; }
  label="local container $LOCAL_CONTAINER"
  ref="local"
else
  [ -f "$PROJECTS" ] || die "$PROJECTS is missing (staging_ref, staging_region, production_ref)"
  get() { sed -n "s/^$1=\\([a-z0-9-]*\\)\$/\\1/p" "$PROJECTS" | head -1; }
  ref="$(get staging_ref)"
  region="$(get staging_region)"
  prod="$(get production_ref)"
  [[ "$ref" =~ ^[a-z]{20}$ ]] || die "staging_ref in $PROJECTS is not a project ref"
  [[ "$prod" =~ ^[a-z]{20}$ ]] || die "production_ref in $PROJECTS is not a project ref"
  [[ "$region" =~ ^[a-z]{2}-[a-z]+-[0-9]$ ]] || die "staging_region in $PROJECTS is not a region"
  [ "$ref" != "$prod" ] || die "the staging ref is the production ref"
  image="$(docker inspect -f '{{.Config.Image}}' "$LOCAL_CONTAINER" 2>/dev/null || true)"
  [ -n "$image" ] || die "the local Supabase image (for psql) is not available: npm run db:start once"
  export PGHOST="aws-0-${region}.pooler.supabase.com" PGPORT=5432 PGDATABASE=postgres PGUSER="postgres.${ref}" PGSSLMODE=require PGCONNECT_TIMEOUT=10
  if [ -z "${PGPASSWORD:-}" ]; then
    printf 'password of postgres on the STAGING project %s (hidden): ' "$ref" >&2
    IFS= read -rs PGPASSWORD
    echo >&2
    [ -n "$PGPASSWORD" ] || die "empty password"
    export PGPASSWORD
  fi
  run_psql() { docker run --rm --pull never "$@" -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGSSLMODE -e PGCONNECT_TIMEOUT -e PGPASSWORD --entrypoint psql "$image" -X; }
  q() { run_psql -i -q -At -v ON_ERROR_STOP=1 "$@"; }
  qtty() { run_psql -it "$@"; }
  label="Supabase project $ref (session pooler, $region, TLS)"
fi

# ----------------------------------------------------------- identity
echo "target: $label"
who="$(echo "select current_user || ' @ ' || current_database() || ', PostgreSQL ' || current_setting('server_version') || ', TLS ' || coalesce((select ssl::text from pg_stat_ssl where pid = pg_backend_pid()), 'n/a');" | q)" || die "could not connect"
echo "connected as: $who"
has_settings="$(echo "select to_regclass('participation.settings') is not null;" | q)"
marker="none"
if [ "$has_settings" = t ]; then
  marker="$(echo "select coalesce((select environment || case when operations_enabled then ' (enabled)' else ' (disabled)' end from participation.settings), 'undeclared');" | q)"
fi
echo "environment marker: $marker"
if [ "$marker" != none ] && [ "$marker" != undeclared ] && [ "${marker%% *}" != "$expected_env" ]; then
  die "this database declares '${marker%% *}', not '$expected_env'"
fi

echo "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);" | q >/dev/null 2>&1 || true
applied="$(echo "select coalesce(string_agg(version, ' ' order by version), '') from supabase_migrations.schema_migrations;" | q)"
pending=()
for f in "$MIGRATIONS"/*.sql; do
  v="$(basename "$f" | cut -d_ -f1)"
  [[ " $applied " == *" $v "* ]] || pending+=("$f")
done
echo "migrations applied: ${applied:-none}"
echo "migrations pending: $( [ ${#pending[@]} -eq 0 ] && echo none || for f in ${pending[@]+"${pending[@]}"}; do printf '%s ' "$(basename "$f")"; done)"

[ "$action" = --check ] && exit 0

# ------------------------------------------------------- confirmation
if [ "$target" != local ]; then
  printf 'type the project ref again to go on: ' >&2
  IFS= read -r again
  [ "$again" = "$ref" ] || die "the ref typed does not match"
fi

case "$action" in
  --apply)
    # ${pending[@]+...}: an empty array is "unbound" for macOS's bash 3.2
    for f in ${pending[@]+"${pending[@]}"}; do
      name="$(basename "$f" .sql)"
      v="${name%%_*}"
      # one transaction per migration, its tracking row included: the file's
      # own begin; / commit; (exactly one each) become the outer ones
      [ "$(grep -cx 'begin;' "$f")" = 1 ] && [ "$(grep -cx 'commit;' "$f")" = 1 ] || die "$name: needs exactly one 'begin;' and one 'commit;' line"
      {
        echo "begin;"
        grep -vx -e 'begin;' -e 'commit;' "$f"
        echo "insert into supabase_migrations.schema_migrations (version, name) values ('$v', '${name#*_}');"
        echo "commit;"
      } | q >/dev/null || die "$name failed: nothing of it was applied"
      echo "applied: $name"
    done
    # the marker: declared explicitly, with the switch OFF
    if [ "$(echo "select to_regclass('participation.settings') is not null;" | q)" = t ] &&
       [ "$(echo "select count(*) from participation.settings;" | q)" = 0 ]; then
      echo "set role mv_participation_owner; insert into participation.settings (singleton, environment, operations_enabled) values (true, '$expected_env', false);" | q >/dev/null
      echo "environment marker declared: $expected_env (operations disabled: --enable when ready)"
    fi
    ;;
  --enable | --disable)
    value=$([ "$action" = --enable ] && echo true || echo false)
    echo "set role mv_participation_owner; update participation.settings set operations_enabled = $value where environment = '$expected_env';" | q >/dev/null
    echo "operations_enabled = $value"
    echo "note: open connections see it at their next query; nothing else is needed"
    ;;
  --set-backend-password)
    echo "psql will ask for the new password twice; it is hashed here (SCRAM) and only the hash is sent"
    qtty -c '\password mv_participation_backend'
    ;;
esac
