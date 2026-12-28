#!/usr/bin/env bash
# Stop hook: Claude can't finish a turn in a cloud session while
# scripts/check.sh fails. Exit 2 = failed, Claude reads stderr and keeps
# working. Exit 0 = passed or nothing to check.
#
# Local sessions are skipped (hooks run outside the sandbox). Turns that
# changed nothing since the last pass are skipped, so questions don't cost a
# 5-minute run. After three failed tries on the same session it gives up, so
# failing code can still reach a PR: CI is the gate that holds.
[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 2

input="$(cat)"
session="$(printf '%s' "$input" | sed -n 's/.*"session_id" *: *"\([^"]*\)".*/\1/p')"
state="/tmp/claude-check-${session:-default}"

# Fingerprint of the work: tracked diff against main plus untracked files.
base="$(git merge-base HEAD origin/main 2>/dev/null || echo HEAD)"
fp="$( { git diff "$base"; git ls-files --others --exclude-standard | xargs -r sha1sum; } 2>/dev/null | sha1sum | cut -d' ' -f1)"
[ "$fp" = "$(cat "$state.passed" 2>/dev/null)" ] && exit 0
# Nothing changed against main: nothing to check.
[ -z "$(git diff --name-only "$base")$(git ls-files --others --exclude-standard)" ] && exit 0

tries=$(( $(cat "$state.tries" 2>/dev/null || echo 0) + 1 ))
if bash scripts/check.sh >&2; then
  echo "$fp" > "$state.passed"; rm -f "$state.tries"; exit 0
fi
if [ "$tries" -ge 3 ]; then
  rm -f "$state.tries"
  echo "Checks still failing after 3 tries; stopping. Say so in your reply and PR." >&2
  exit 0
fi
echo "$tries" > "$state.tries"
echo "scripts/check.sh failed (try $tries of 3). Fix the failures above, then finish." >&2
exit 2
