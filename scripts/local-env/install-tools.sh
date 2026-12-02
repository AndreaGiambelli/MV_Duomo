#!/bin/bash
# Installs the container runtime for the local Supabase into .tools/ (inside
# the repository, ignored by git): Colima, Lima and the Docker CLI, at the
# pinned versions below, verified against their SHA-256 before use.
#
#   scripts/local-env/install-tools.sh
#
# No sudo, nothing outside the repository except what Colima itself keeps
# in ~/.colima and ~/.lima (the VM), no change to PATH or shell profiles:
# source scripts/local-env/env.sh in the shell that needs the tools.
# Apple Silicon (arm64) macOS only. Wrangler and the Supabase CLI are npm
# dev dependencies in devtools/ (npm ci --prefix devtools).
set -euo pipefail

COLIMA_VERSION=0.10.3
COLIMA_SHA256=980ad8bf61a4ca370243f4cb41401a61276dcd2c2502bee7b9b86f9250169f34
LIMA_VERSION=2.3.0
LIMA_SHA256=b7af444bd8f91d3c307477e562f2cf3bd7595d62b9429185e4fa841563578cfc
DOCKER_CLI_VERSION=29.10.1
# download.docker.com publishes no checksum file: hash recorded on first
# download (2 December 2026)
DOCKER_CLI_SHA256=c4fc3a3afe720b76a23d499a8f43d5b9774a09f7b85f1af75d9005b32a7b2cf4

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TOOLS="$ROOT/.tools"
[ "$(uname -s)-$(uname -m)" = "Darwin-arm64" ] || { echo "macOS arm64 only"; exit 1; }
mkdir -p "$TOOLS/bin" "$TOOLS/downloads"

fetch() { # url file sha256
  local url=$1 file="$TOOLS/downloads/$2" sum=$3
  [ -f "$file" ] || curl -fsSL --retry 3 -o "$file" "$url"
  echo "$sum  $file" | shasum -a 256 -c - >/dev/null || { echo "checksum mismatch: $2"; rm -f "$file"; exit 1; }
}

fetch "https://github.com/abiosoft/colima/releases/download/v$COLIMA_VERSION/colima-Darwin-arm64" colima-$COLIMA_VERSION "$COLIMA_SHA256"
install -m 0755 "$TOOLS/downloads/colima-$COLIMA_VERSION" "$TOOLS/bin/colima"

fetch "https://github.com/lima-vm/lima/releases/download/v$LIMA_VERSION/lima-$LIMA_VERSION-Darwin-arm64.tar.gz" lima-$LIMA_VERSION.tar.gz "$LIMA_SHA256"
rm -rf "$TOOLS/lima" && mkdir -p "$TOOLS/lima"
tar -xzf "$TOOLS/downloads/lima-$LIMA_VERSION.tar.gz" -C "$TOOLS/lima"

fetch "https://download.docker.com/mac/static/stable/aarch64/docker-$DOCKER_CLI_VERSION.tgz" docker-$DOCKER_CLI_VERSION.tgz "$DOCKER_CLI_SHA256"
tar -xzf "$TOOLS/downloads/docker-$DOCKER_CLI_VERSION.tgz" -C "$TOOLS/downloads" docker/docker
install -m 0755 "$TOOLS/downloads/docker/docker" "$TOOLS/bin/docker"

echo "installed in $TOOLS:"
"$TOOLS/bin/colima" version | head -1
"$TOOLS/lima/bin/limactl" --version
"$TOOLS/bin/docker" --version
