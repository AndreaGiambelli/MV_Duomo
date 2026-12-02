# Source this in a shell to use the project's local tools (no global change):
#
#   source scripts/local-env/env.sh
#
# Puts .tools/ (Colima, Lima, Docker CLI) and devtools/ (Wrangler, Supabase
# CLI) first in PATH for this shell only, and points the Docker CLI and the
# Supabase CLI at Colima's Docker socket.
MV_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-${(%):-%x}}")/../.." && pwd)"
export PATH="$MV_ROOT/.tools/bin:$MV_ROOT/.tools/lima/bin:$MV_ROOT/devtools/node_modules/.bin:$PATH"
export DOCKER_HOST="unix://$HOME/.colima/mv-duomo/docker.sock"
# Wrangler: no usage reports from this machine
export WRANGLER_SEND_METRICS=false
# Supabase CLI: no telemetry (PostHog) and no update check. Measured: without
# these the CLI opens an HTTPS connection to an external host during the
# local tests; with them, nothing leaves the machine.
export DO_NOT_TRACK=1
export SUPABASE_TELEMETRY_DISABLED=1
export SUPABASE_NO_UPDATE_NOTIFIER=1
