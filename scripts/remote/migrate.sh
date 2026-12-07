#!/bin/bash
# Migrations and the poll's administrative settings on a REMOTE Supabase
# project, without ever putting a password or a full connection string in
# the shell history, a process's arguments, a log, a file or the chat.
#
#   scripts/remote/migrate.sh staging --check     who is the target, what is pending;
#                                                 strictly read-only, also on an empty database
#   scripts/remote/migrate.sh staging --apply     apply what is pending, then declare
#                                                 the environment marker (switch OFF)
#   scripts/remote/migrate.sh staging --enable    participation.settings.operations_enabled = true
#   scripts/remote/migrate.sh staging --disable   ... = false (rollback: blocks every deployment)
#   scripts/remote/migrate.sh staging --set-backend-password
#                                                 psql's \password for mv_participation_backend
#                                                 (hashed on this Mac, never sent in clear)
#   ... --enable|--disable|--set-backend-password --module contributions|research_analytics
#                                                 the same for another module: each module has
#                                                 its own marker and switch (<module>.settings)
#                                                 and its own role; without --module:
#                                                 participation, as before
#   scripts/remote/migrate.sh local --check|--apply|--enable|--disable [--module ...]
#                                                 the same against the local container (tests)
#
# --check shows every module's marker; --apply declares the marker of every
# module whose settings table exists and is empty, always with the switch OFF.
#
# Production is refused in this phase.
#
# Target: .remote-projects (ignored by git; nothing in it is secret), values
# copied from the Supabase dashboard, never composed:
#     staging_ref=<20 lowercase letters>
#     staging_pooler_host=<Connect > Session pooler: e.g. aws-1-eu-central-1.pooler.supabase.com>
#     staging_ca_cert=<Database Settings > SSL Configuration > Download certificate:
#                      path of the saved file, absolute or relative to the repository>
#     production_ref=<20 lowercase letters>
# The script refuses a missing or malformed value, a staging ref equal to
# production's, and a database whose environment marker says otherwise;
# before changing anything it shows what it reached and asks you to type the
# ref again. The connection goes through the session pooler (port 5432, user
# postgres.<ref>: the pooler only reaches that project) with
# sslmode=verify-full against the project's CA certificate: the server's
# certificate chain AND its host name are verified, not just encryption.
#
# Nothing runs before the confirmation except reads: --check (and the checks
# of every other action) run in read-only transactions and create nothing,
# not even the migration history table; DDL happens only after the ref is
# typed again.
#
# Credentials: the password is typed at a hidden prompt (read -s) into a
# variable of this script that is NOT exported, so no child process of the
# Mac (docker CLI included) carries it in its environment or arguments. It
# reaches the container as the first line of psql's standard input, where a
# shell reads it and hands it to psql; it is not part of the container's
# configuration (docker inspect does not show it). Residual exposure,
# while psql runs: psql's process environment inside the container, readable
# by whoever controls the Docker socket or Colima's VM (that is: this macOS
# user, who already holds the password). See docs/backend-staging-guide.md.
# psql runs from the Supabase image already on this Mac (--pull never: no
# download, no install, nothing linked: no "supabase link", no .temp files).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=../local-env/env.sh
source "$ROOT/scripts/local-env/env.sh"
MIGRATIONS="${MV_MIGRATIONS_DIR:-$ROOT/supabase/migrations}"
PROJECTS="${MV_REMOTE_PROJECTS:-$ROOT/.remote-projects}"
LOCAL_CONTAINER=supabase_db_mv-duomo
# the Docker CLI; tests put a stand-in here (tests/local/remote-migrate.test.js)
DOCKER="${MV_DOCKER:-docker}"
# psql's options: given to psql, after the image name, never to docker
PSQL_BATCH=(-X -q -At -v ON_ERROR_STOP=1)

die() { echo "refused: $*" >&2; exit 1; }
target="${1:-}"
action="${2:-}"
case "$target" in
  staging) expected_env=staging ;;
  local) expected_env=development ;;
  production) die "production is not in this phase (docs/backend-staging-guide.md)" ;;
  *) die "usage: $0 staging|local --check|--apply|--enable|--disable|--set-backend-password [--module participation|contributions|research_analytics]" ;;
esac
case "$action" in --check | --apply | --enable | --disable | --set-backend-password) ;; *) die "unknown action '${action}'" ;; esac
# the modules with a marker and a switch of their own (<module>.settings)
MODULES=(participation contributions research_analytics)
module=participation
if [ $# -gt 2 ]; then
  [ "${3:-}" = --module ] && [ $# -eq 4 ] || die "usage: $0 $target $action [--module participation|contributions|research_analytics]"
  case "$action" in --enable | --disable | --set-backend-password) ;; *) die "--module goes with --enable, --disable or --set-backend-password" ;; esac
  module="$4"
fi
case " ${MODULES[*]} " in *" $module "*) ;; *) die "unknown module '$module'" ;; esac

# ------------------------------------------------------------- connection
if [ "$target" = local ]; then
  "$DOCKER" inspect "$LOCAL_CONTAINER" >/dev/null 2>&1 || die "local Supabase is not running (npm run db:start)"
  q() { "$DOCKER" exec -i "$LOCAL_CONTAINER" psql -U postgres -d postgres "${PSQL_BATCH[@]}" "$@"; }
  qtty() { die "--set-backend-password is for remote projects (locally: scripts/local-env/provision-local-roles.sh)"; }
  label="local container $LOCAL_CONTAINER"
  ref="local"
else
  [ -z "${PGPASSWORD:-}" ] || die "PGPASSWORD is set in this shell's environment: unset it, the script asks for the password itself"
  [ -f "$PROJECTS" ] || die "$PROJECTS is missing (staging_ref, staging_pooler_host, staging_ca_cert, production_ref)"
  get() { sed -n "s/^$1=//p" "$PROJECTS" | head -1; }
  ref="$(get staging_ref)"
  prod="$(get production_ref)"
  host="$(get staging_pooler_host)"
  cert="$(get staging_ca_cert)"
  [[ "$ref" =~ ^[a-z]{20}$ ]] || die "staging_ref in $PROJECTS is not a project ref"
  [[ "$prod" =~ ^[a-z]{20}$ ]] || die "production_ref in $PROJECTS is not a project ref"
  [ "$ref" != "$prod" ] || die "the staging ref is the production ref"
  # the host as the dashboard shows it (<provider>-<cluster index>-<region>):
  # the index is not derived from the region, so it is copied, not composed
  [[ "$host" =~ ^[a-z]+-[0-9]+-[a-z0-9]+(-[a-z0-9]+)*\.pooler\.supabase\.com$ ]] ||
    die "staging_pooler_host in $PROJECTS is not a Supabase pooler host (copy it from Connect > Session pooler)"
  [ -n "$cert" ] || die "staging_ca_cert in $PROJECTS is missing (Database Settings > SSL Configuration > Download certificate)"
  case "$cert" in /*) ;; *) cert="$ROOT/$cert" ;; esac
  [[ "$cert" != *[:,]* ]] || die "staging_ca_cert: the path can't contain ':' or ','"
  [ -f "$cert" ] && grep -q -- '-----BEGIN CERTIFICATE-----' "$cert" || die "staging_ca_cert: $cert is not a PEM certificate"
  image="$("$DOCKER" inspect -f '{{.Config.Image}}' "$LOCAL_CONTAINER" 2>/dev/null)" || image=""
  [ -n "$image" ] || die "the local Supabase image (for psql) is not available: npm run db:start once"
  export PGHOST="$host" PGPORT=5432 PGDATABASE=postgres PGUSER="postgres.${ref}" PGSSLMODE=verify-full PGSSLROOTCERT=/mv/ca.crt PGCONNECT_TIMEOUT=10
  # docker's own options (these are the only ones before the image name)
  DOCKER_OPTS=(--rm --pull never -e PGHOST -e PGPORT -e PGDATABASE -e PGUSER -e PGSSLMODE -e PGSSLROOTCERT -e PGCONNECT_TIMEOUT --volume "$cert:/mv/ca.crt:ro")
  printf 'password of postgres on the STAGING project %s (hidden): ' "$ref" >&2
  IFS= read -rs pw || pw=""
  echo >&2
  [ -n "$pw" ] || die "empty password"
  # batch: stdin = the password line, then the SQL. The shell in the
  # container takes the first line and execs psql with the rest of stdin.
  PASS_THEN_PSQL='IFS= read -r PGPASSWORD || exit 2; export PGPASSWORD; exec psql "$@"'
  q() {
    { printf '%s\n' "$pw"; cat; } |
      "$DOCKER" run -i "${DOCKER_OPTS[@]}" --entrypoint sh "$image" -c "$PASS_THEN_PSQL" sh "${PSQL_BATCH[@]}" "$@"
  }
  # interactive (\password): a terminal, no stdin to carry the password, so
  # psql asks for the connection password itself, on the terminal
  qtty() { "$DOCKER" run -it "${DOCKER_OPTS[@]}" --entrypoint psql "$image" -X "$@"; }
  label="Supabase project $ref (session pooler $host, TLS verify-full)"
fi
# reads before the confirmation: in a read-only transaction, whatever they say
qr() { { echo "set session characteristics as transaction read only;"; cat; } | q; }

# ----------------------------------------------------------- identity
echo "target: $label"
who="$(echo "select current_user || ' @ ' || current_database() || ', PostgreSQL ' || current_setting('server_version') || ', TLS ' || coalesce((select ssl::text from pg_stat_ssl where pid = pg_backend_pid()), 'n/a');" | qr)" || die "could not connect"
echo "connected as: $who"
# every module's marker: all must agree with the target, whatever the action
marker="none"
for m in "${MODULES[@]}"; do
  has_settings="$(echo "select to_regclass('$m.settings') is not null;" | qr)" || die "could not read the database"
  this="none"
  if [ "$has_settings" = t ]; then
    this="$(echo "select coalesce((select environment || case when operations_enabled then ' (enabled)' else ' (disabled)' end from $m.settings), 'undeclared');" | qr)" || die "could not read the environment marker"
  fi
  if [ "$m" = participation ]; then echo "environment marker: $this"; else echo "environment marker [$m]: $this"; fi
  if [ "$this" != none ] && [ "$this" != undeclared ] && [ "${this%% *}" != "$expected_env" ]; then
    die "this database declares '${this%% *}', not '$expected_env'"
  fi
  [ "$m" = "$module" ] && marker="$this"
done

# the history table may not exist yet (empty database): then nothing is applied
has_history="$(echo "select to_regclass('supabase_migrations.schema_migrations') is not null;" | qr)" || die "could not read the database"
applied=""
if [ "$has_history" = t ]; then
  applied="$(echo "select coalesce(string_agg(version, ' ' order by version), '') from supabase_migrations.schema_migrations;" | qr)" || die "could not read the migration history"
fi
pending=()
for f in "$MIGRATIONS"/*.sql; do
  v="$(basename "$f" | cut -d_ -f1)"
  [[ " $applied " == *" $v "* ]] || pending+=("$f")
done
echo "migration history table: $([ "$has_history" = t ] && echo present || echo 'absent (created by --apply)')"
echo "migrations applied: ${applied:-none}"
echo "migrations pending: $( [ ${#pending[@]} -eq 0 ] && echo none || for f in ${pending[@]+"${pending[@]}"}; do printf '%s ' "$(basename "$f")"; done)"

[ "$action" = --check ] && exit 0

case "$action" in
  --enable | --disable)
    case "$marker" in none | undeclared) die "no environment marker on this database (--apply declares it): nothing to switch" ;; esac ;;
esac

# ------------------------------------------------------- confirmation
if [ "$target" != local ]; then
  printf 'type the project ref again to go on: ' >&2
  IFS= read -r again || again=""
  [ "$again" = "$ref" ] || die "the ref typed does not match"
fi

case "$action" in
  --apply)
    if [ ${#pending[@]} -gt 0 ] && [ "$has_history" != t ]; then
      echo "create schema if not exists supabase_migrations; create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);" | q >/dev/null ||
        die "could not create the migration history table"
      echo "created: supabase_migrations.schema_migrations"
    fi
    # ${pending[@]+...}: an empty array is "unbound" for macOS's bash 3.2
    for f in ${pending[@]+"${pending[@]}"}; do
      name="$(basename "$f" .sql)"
      v="${name%%_*}"
      # one transaction per migration, its tracking row included: the file's
      # own begin; / commit; (exactly one each) become the outer ones. A
      # version applied meanwhile by someone else fails on the primary key.
      [ "$(grep -cx 'begin;' "$f")" = 1 ] && [ "$(grep -cx 'commit;' "$f")" = 1 ] || die "$name: needs exactly one 'begin;' and one 'commit;' line"
      {
        echo "begin;"
        grep -vx -e 'begin;' -e 'commit;' "$f"
        echo "insert into supabase_migrations.schema_migrations (version, name) values ('$v', '${name#*_}');"
        echo "commit;"
      } | q >/dev/null || die "$name failed: nothing of it was applied"
      echo "applied: $name"
    done
    # each module's marker: declared explicitly, with the switch OFF
    for m in "${MODULES[@]}"; do
      if [ "$(echo "select to_regclass('$m.settings') is not null;" | q)" = t ] &&
         [ "$(echo "select count(*) from $m.settings;" | q)" = 0 ]; then
        echo "set role mv_${m}_owner; insert into $m.settings (singleton, environment, operations_enabled) values (true, '$expected_env', false);" | q >/dev/null ||
          die "could not declare the environment marker of $m"
        if [ "$m" = participation ]; then
          echo "environment marker declared: $expected_env (operations disabled: --enable when ready)"
        else
          echo "environment marker declared [$m]: $expected_env (operations disabled: --enable --module $m when ready)"
        fi
      fi
    done
    ;;
  --enable | --disable)
    value=$([ "$action" = --enable ] && echo true || echo false)
    updated="$(echo "set role mv_${module}_owner; with u as (update $module.settings set operations_enabled = $value where environment = '$expected_env' returning 1) select count(*) from u;" | q)" ||
      die "the update failed: nothing changed"
    [ "$updated" = 1 ] || die "no marker row for '$expected_env' was updated (${updated:-?} rows): nothing changed"
    echo "operations_enabled = $value ($module only)"
    echo "note: open connections see it at their next query; nothing else is needed"
    ;;
  --set-backend-password)
    echo "psql asks for the postgres password again (connection), then the new one twice;"
    echo "the new one is hashed here (SCRAM) and only the hash is sent"
    qtty -c "\\password mv_${module}_backend"
    ;;
esac
