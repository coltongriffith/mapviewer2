#!/usr/bin/env bash
# Fast pre-PR checks: the same commands as the `test` job in
# .github/workflows/ci.yml, minus the configured-auth build. The Playwright
# suites stay in CI (6 shards, too slow here). Runs every check, lists the
# failures at the end, exits non-zero if any failed.
#
# Used by the Stop hook (.claude/hooks/on-stop.sh) and by hand:
#   bash scripts/check.sh
set -u
cd "$(dirname "$0")/.." || exit 2

[ -d node_modules ] || npm ci --no-audit --no-fund || { echo "npm ci failed"; exit 1; }

failed=()
run() {
  local name="$1"; shift
  echo "::: $name"
  if ! "$@"; then failed+=("$name"); fi
}

run "browser buckets" node scripts/check-browser-buckets.mjs
run "lint"            npm run lint --silent
run "unit tests"      npm test --silent
run "build"           npm run build --silent
run "budgets"         npm run budgets --silent

if [ ${#failed[@]} -gt 0 ]; then
  echo
  echo "Failed: ${failed[*]}"
  exit 1
fi
echo
echo "All checks passed."
