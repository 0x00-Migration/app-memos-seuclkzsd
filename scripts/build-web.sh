#!/bin/sh
# build-web.sh: rebuilds prebuilt/web.tar.gz, the Memos web client, from upstream/web (the git submodule,
# at the pinned version) with the patches in patches/ applied (there are none at present).
#
# Needs bun (1.4.5 was used) and network access for the web client's dependencies. Bun installs them
# from upstream/web/package.json (it takes the versions over from upstream's pnpm-lock.yaml).
# Not needed to install the app: the built archive is in the repository.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
WEB="$ROOT/upstream/web"
[ -f "$WEB/package.json" ] || { echo "build-web: upstream/ is empty; run: git submodule update --init --depth 1" >&2; exit 1; }
for p in "$ROOT"/patches/*.patch; do
  [ -f "$p" ] || continue
  git -C "$ROOT/upstream" apply --check "$p" 2>/dev/null && git -C "$ROOT/upstream" apply "$p" && echo "build-web: applied $(basename "$p")"
done
cd "$WEB"
bun install
bun run build
tar -czf "$ROOT/prebuilt/web.tar.gz" -C "$WEB/dist" .
cd "$ROOT/prebuilt"
sha256sum memos_*_linux_amd64.tar.gz web.tar.gz > SHA256SUMS
echo "build-web: prebuilt/web.tar.gz and prebuilt/SHA256SUMS are rewritten; run 'bun run unpack' next"
