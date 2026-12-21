#!/usr/bin/env bash
# Linux only. An OS file lock covers the complete service or cold backup.
set -euo pipefail
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
export COUNCIL_DATA="${COUNCIL_DATA:-$HOME/.local/share/ai-council}"
export WRANGLER_SEND_METRICS=false NEXT_TELEMETRY_DISABLED=1
export RAYON_NUM_THREADS="${RAYON_NUM_THREADS:-2}" GOMAXPROCS="${GOMAXPROCS:-2}"
die() { printf '%s\n' "$*" >&2; exit 1; }
[[ "$(id -u)" != 0 ]] || die 'Use a dedicated non-root account.'
[[ "$COUNCIL_DATA" == /* && "$COUNCIL_DATA" == "$(realpath -m -- "$COUNCIL_DATA")" ]] || die 'Set a canonical absolute COUNCIL_DATA path.'
[[ "$COUNCIL_DATA/" != "$PWD/"* && "$PWD/" != "$COUNCIL_DATA/"* ]] || die 'Keep all state outside the source tree.'
command -v flock >/dev/null || die 'Missing flock (util-linux)'
node -e "if (+process.versions.node.split('.')[0] !== 24) throw Error('Install Node.js 24 LTS')"
check_target() {
  [[ ! -e "$COUNCIL_DATA" && ! -L "$COUNCIL_DATA" ]] || die 'Data path exists. Refusing to initialize over it. Use start for an existing instance.'
}
lock_state() {
  [[ -d "$COUNCIL_DATA" && "$(stat -c '%u:%a' -- "$COUNCIL_DATA")" == "$(id -u):700" ]] || die 'Expected a private initialized directory (owner only, mode 700).'
  exec 9< "$COUNCIL_DATA"
  flock -n 9 || die 'This instance is busy. Stop only its own process before maintenance.'
}
case "${1:-}" in
  install|build)
    [[ "$1" != install ]] || check_target
    node scripts/check-release.mjs
    node scripts/configure-site.mjs --local
    if [[ "$(pnpm --version 2>/dev/null || true)" != 11.25.0 ]]; then
      npm install --prefix .sites-runtime/tools --no-audit --no-fund --ignore-scripts --no-save pnpm@11.25.0
      export PATH="$PWD/.sites-runtime/tools/node_modules/.bin:$PATH"
    fi
    [[ "$(pnpm --version)" == 11.25.0 ]] || die 'pnpm version mismatch'
    pnpm install --frozen-lockfile
    pnpm run prepare:local
    pnpm run typecheck
    pnpm run build
    node scripts/check-release.mjs
    [[ "$1" == install ]] || exit 0
    check_target
    exec node selfhost/main.mjs init
    ;;
  init) check_target; exec node selfhost/main.mjs init ;;
  start) lock_state; exec node selfhost/main.mjs start ;;
  backup) lock_state; exec python3 selfhost/snapshot.py backup "${2:?Specify an unused absolute backup directory}" ;;
  restore) check_target; exec python3 selfhost/snapshot.py restore "${2:?Specify a trusted snapshot directory}" ;;
  *) die 'Usage: bash scripts/selfhost.sh install | build | init | start | backup /absolute/new | restore /absolute/snapshot' ;;
esac
