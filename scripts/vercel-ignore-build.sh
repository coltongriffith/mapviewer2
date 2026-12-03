#!/usr/bin/env bash
# Vercel "Ignored Build Step" (vercel.json ignoreCommand).
# Exit 0 = skip this deployment, exit 1 = build it.
#
# Skips PREVIEW builds when a push only touches files the deployed site never
# reads: tests, CI, migrations, docs, raw data and scripts that run in CI or by
# hand. Production always builds. Anything unexpected builds. The scripts the
# build itself runs (generate-blog.js and blog-data/) always build.
set -u

[ "${VERCEL_ENV:-}" = "production" ] && { echo "production: build"; exit 1; }
prev="${VERCEL_GIT_PREVIOUS_SHA:-}"
[ -z "$prev" ] && { echo "no previous deployment: build"; exit 1; }

files=$(git diff --name-only "$prev" HEAD 2>/dev/null) || { echo "cannot diff against $prev: build"; exit 1; }
[ -z "$files" ] && { echo "no file changes: build"; exit 1; }

while IFS= read -r f; do
  case "$f" in
    scripts/generate-blog.js|scripts/blog-data/*) echo "site build input changed ($f): build"; exit 1 ;;
    tests/*|e2e/*|supabase/*|docs/*|.github/*|.claude/*|data/*|scripts/*) ;;
    *.md) [ "${f#*/}" = "$f" ] || { echo "nested markdown ($f): build"; exit 1; } ;;
    *) echo "site file changed ($f): build"; exit 1 ;;
  esac
done <<< "$files"

echo "only scripts, tests, data or docs changed: skip preview"
exit 0
