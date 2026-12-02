#!/bin/bash
# The local backend environment in three commands (also: npm run db:start,
# db:stop, db:status):
#
#   scripts/local-env/db.sh start    VM + local Supabase + local role passwords
#   scripts/local-env/db.sh stop     local Supabase and the VM, CPU and RAM freed
#   scripts/local-env/db.sh status   is anything running? (prints no key)
#
# Local only: nothing here reaches a remote service. Data stays in the VM
# between stop and start.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=env.sh
source "$ROOT/scripts/local-env/env.sh"
cd "$ROOT"
PROFILE=mv-duomo

vm_running() { colima status "$PROFILE" >/dev/null 2>&1; }
db_running() { docker inspect -f '{{.State.Running}}' supabase_db_mv-duomo 2>/dev/null | grep -q true; }

case "${1:-}" in
  start)
    if vm_running; then echo "VM: already running"; else
      echo "VM: starting (about 20 s)..."
      colima start "$PROFILE" >/dev/null 2>&1 || colima start "$PROFILE" --vm-type vz --cpu 4 --memory 6 --disk 40 --mount-type virtiofs
    fi
    echo "Supabase: starting..."
    supabase start >/dev/null
    scripts/local-env/provision-local-roles.sh
    echo "ready. For Wrangler: source .env.hyperdrive.local"
    ;;
  stop)
    if vm_running; then
      if db_running; then echo "Supabase: stopping (local data kept)..."; supabase stop >/dev/null; fi
      echo "VM: stopping..."; colima stop "$PROFILE" >/dev/null 2>&1
    fi
    echo "stopped: nothing of the local environment is running"
    ;;
  status)
    if vm_running; then echo "VM ($PROFILE): running"; else echo "VM ($PROFILE): stopped"; echo "Supabase: stopped"; exit 0; fi
    if db_running; then
      echo "Supabase: running ($(docker ps --filter name=_mv-duomo -q | wc -l | tr -d ' ') containers)"
      echo "  database:   127.0.0.1:54322"
      echo "  API:        http://127.0.0.1:54321"
      echo "  Studio:     http://127.0.0.1:54323"
    else
      echo "Supabase: stopped (VM still on: 'stop' frees CPU and RAM)"
    fi
    ;;
  *)
    echo "usage: $0 start|stop|status" >&2
    exit 2
    ;;
esac
