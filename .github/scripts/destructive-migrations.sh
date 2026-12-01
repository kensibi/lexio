#!/usr/bin/env bash
# Print pending supabase migration files that contain destructive statements.
# Usage: destructive-migrations.sh BASE_SHA HEAD_SHA   (run from the repo root)
# BASE_SHA may be empty or not an ancestor of HEAD_SHA: then every migration at
# HEAD is checked (fail closed).
#
# Notes for callers:
# - Matching is a text search for DROP TABLE|COLUMN|SCHEMA (case-insensitive,
#   any whitespace between the words, including newlines). Text inside SQL
#   comments (e.g. "-- DROP TABLE") is also flagged: the safe direction, it just
#   forces a manual run.
# - Exit 0: success, output may be empty (nothing destructive).
#   Exit 2: usage error (wrong arg count, HEAD_SHA not a commit).
#   Any other non-zero (git or grep failure): "could not determine"; callers
#   MUST treat non-zero as failure, never as "not destructive".
# - Renames are treated as delete + add, so a renamed file is checked in full.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 BASE_SHA HEAD_SHA" >&2
  exit 2
fi

BASE_SHA="$1"
HEAD_SHA="$2"
PATTERN='DROP[[:space:]]+(TABLE|COLUMN|SCHEMA)'

if ! git rev-parse --verify --quiet "${HEAD_SHA}^{commit}" >/dev/null; then
  echo "HEAD_SHA is not a commit: $HEAD_SHA" >&2
  exit 2
fi

list="$(mktemp)"
trap 'rm -f "$list"' EXIT

# NUL-delimited so unusual file names (non-ASCII, spaces) are not quoted.
if [ -n "$BASE_SHA" ] && git merge-base --is-ancestor "$BASE_SHA" "$HEAD_SHA" 2>/dev/null; then
  git diff -z --name-only --no-renames --diff-filter=AM "$BASE_SHA" "$HEAD_SHA" -- 'supabase/migrations/*.sql' >"$list"
else
  echo "::warning::No usable base deployment; checking every migration" >&2
  git ls-tree -r -z --name-only "$HEAD_SHA" -- supabase/migrations >"$list"
fi

while IFS= read -r -d '' f; do
  case "$f" in
    supabase/migrations/*.sql) ;;
    *) continue ;;
  esac
  # A failing git show aborts the script (set -e); it is never "no match".
  content="$(git show "$HEAD_SHA:$f")"
  normalised="$(printf '%s' "$content" | tr -s '[:space:]' ' ')"
  rc=0
  grep -iE "$PATTERN" >/dev/null <<<"$normalised" || rc=$?
  case "$rc" in
    0) printf '%s\n' "$f" ;;
    1) ;;
    *) echo "grep failed on $f" >&2; exit "$rc" ;;
  esac
done <"$list"
exit 0
