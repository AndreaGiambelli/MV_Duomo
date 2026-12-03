#!/bin/bash
# The poll, locally (docs/backend-poll-testing.md):
#
#   npm run poll:dev              the site + the real poll API on
#                                 http://127.0.0.1:8788 (Ctrl+C to stop)
#   npm run poll:seed -- 40       40 synthetic votes in the local poll
#   npm run poll:reset            removes every vote of the local poll
#                                 (synthetic, cast in the browser, aggregated)
#   npm run poll:aggregate        the retention operation on the local poll:
#                                 votes older than 92 days -> daily totals
#
# Local only: every command talks to the local database container
# (supabase_db_mv-duomo) and nothing else. reset touches only the poll's
# votes and write-cap counters: no other table, schema or module.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=env.sh
source "$ROOT/scripts/local-env/env.sh"
cd "$ROOT"
CONTAINER=supabase_db_mv-duomo
POLL=riaccendere-2026
PORT="${POLL_PORT:-8788}"

need_db() {
  docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q true || {
    echo "local Supabase is not running: npm run db:start" >&2
    exit 1
  }
}
psql_local() { docker exec -i "$CONTAINER" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

case "${1:-}" in
  dev)
    need_db
    # .dev.vars: development values only; the pepper is random, made once
    # and kept, so a vote cookie stays valid between restarts
    if [ ! -f .dev.vars ]; then
      umask 077
      {
        echo "MV_ENV=development"
        echo "MV_FEATURES=participation"
        echo "PARTICIPATION_PEPPER=$(openssl rand -hex 32)"
        echo "PARTICIPATION_BOT_CHECK=off"
      } > .dev.vars
      echo "created .dev.vars (local development values, ignored by git)"
    fi
    grep -q '^MV_FEATURES=.*participation' .dev.vars || echo "note: MV_FEATURES in .dev.vars does not include participation: the poll answers 'disabled'"
    scripts/local-env/provision-local-roles.sh
    # shellcheck disable=SC1091
    source .env.hyperdrive.local
    # the real poll: decided by the build, not by the URL
    MV_POLL_MODE=live python3 scripts/build.py | tail -2
    echo
    echo "  article with the real local poll: http://127.0.0.1:${PORT}/le-luci-in-duomo/#riaccendere"
    echo "  (the demo: python3 scripts/build.py && python3 serve.py, a separate server)"
    echo "  stop: Ctrl+C"
    echo
    exec wrangler pages dev dist --port "$PORT" --ip 127.0.0.1
    ;;
  seed)
    need_db
    n="${2:-40}"
    [[ "$n" =~ ^[0-9]{1,5}$ ]] && [ "$n" -ge 1 ] && [ "$n" -le 10000 ] || { echo "usage: $0 seed N (1-10000)" >&2; exit 2; }
    # synthetic = true, random 32-byte keys (no token behind them), today's
    # date; an uneven spread over the four answers
    psql_local -v n="$n" -v poll="$POLL" <<'SQL'
insert into participation.votes (poll_id, dedupe_key, choice, synthetic)
select :'poll',
       decode(md5(random()::text || i) || md5(random()::text || -i), 'hex'),
       (array['permanente','occasioni','occasioni','no','indeciso'])[1 + floor(random() * 5)::int],
       true
  from generate_series(1, :n) as i;
select format('synthetic votes added: %s; votes in %s now: %s (synthetic %s)', :n, :'poll',
              count(*), count(*) filter (where synthetic))
  from participation.votes where poll_id = :'poll';
SQL
    ;;
  reset)
    need_db
    psql_local -v poll="$POLL" <<'SQL'
with v as (delete from participation.votes where poll_id = :'poll' returning 1),
     r as (delete from participation.vote_rate where poll_id = :'poll' returning 1),
     d as (delete from participation.daily_totals where poll_id = :'poll' returning votes)
select format('removed from the local poll %s: %s votes, %s rate counters, %s aggregated votes', :'poll',
              (select count(*) from v), (select count(*) from r), (select coalesce(sum(votes), 0) from d));
SQL
    echo "(a vote cookie in the browser now matches nothing: that browser can vote again)"
    ;;
  aggregate)
    need_db
    # as the module's owner, like the administrative run it stands for
    psql_local -v poll="$POLL" <<'SQL'
set role mv_participation_owner;
select jsonb_pretty(participation.aggregate_expired(:'poll'));
SQL
    ;;
  status)
    need_db
    psql_local -v poll="$POLL" <<'SQL'
select format('%s: %s individual votes (%s synthetic), %s aggregated in %s days', :'poll',
              (select count(*) from participation.votes where poll_id = :'poll'),
              (select count(*) from participation.votes where poll_id = :'poll' and synthetic),
              (select coalesce(sum(votes), 0) from participation.daily_totals where poll_id = :'poll'),
              (select count(distinct day) from participation.daily_totals where poll_id = :'poll'));
SQL
    ;;
  *)
    echo "usage: $0 dev | seed N | reset | aggregate | status" >&2
    exit 2
    ;;
esac
