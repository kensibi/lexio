#!/usr/bin/env bash
# Print pending supabase migration files that contain destructive statements.
# Usage: destructive-migrations.sh BASE_SHA HEAD_SHA   (run from the repo root)
# BASE_SHA may be empty or not an ancestor of HEAD_SHA: then every migration at
# HEAD is checked (fail closed).
#
# Notes for callers:
# - Matching is a text search (case-insensitive, whitespace normalised so
#   newlines/tabs count as spaces) for: DROP TABLE|COLUMN|SCHEMA; any
#   "ALTER TABLE ... DROP" within one statement (so ALTER TABLE t DROP c, DROP IF
#   EXISTS c, ADD x int,DROP y, /*c*/DROP y, and also
#   DROP CONSTRAINT/DEFAULT/NOT NULL, which are flagged on purpose: safe
#   direction); and TRUNCATE. Keywords are delimited by any non-identifier
#   character (not only whitespace), so ",DROP" and "*/DROP" match while
#   identifiers such as dropped_at do not. Text inside SQL comments (e.g. "-- DROP TABLE") is
#   also flagged: it just forces a manual run.
# - Files that are not regular files (mode other than 100644/100755, e.g.
#   symlinks) are flagged without reading content (fail closed).
# - A candidate path containing a newline makes the script exit non-zero.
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
B='[^[:alnum:]_]'
PATTERN="((^|${B})DROP${B}+(TABLE|COLUMN|SCHEMA)(${B}|\$)|(^|${B})ALTER${B}+TABLE[^;]*${B}DROP(${B}|\$)|(^|${B})TRUNCATE(${B}|\$))"

if ! git rev-parse --verify --quiet "${HEAD_SHA}^{commit}" >/dev/null; then
  echo "HEAD_SHA is not a commit: $HEAD_SHA" >&2
  exit 2
fi

list="$(mktemp)"
trap 'rm -f "$list"' EXIT

# NUL-delimited so unusual file names (non-ASCII, spaces) are not quoted.
if [ -n "$BASE_SHA" ] && git merge-base --is-ancestor "$BASE_SHA" "$HEAD_SHA" 2>/dev/null; then
  git diff -z --name-only --no-renames --diff-filter=d "$BASE_SHA" "$HEAD_SHA" -- 'supabase/migrations/*.sql' >"$list"
else
  echo "::warning::No usable base deployment; checking every migration" >&2
  git ls-tree -r -z --name-only "$HEAD_SHA" -- supabase/migrations >"$list"
fi

while IFS= read -r -d '' f; do
  case "$f" in
    supabase/migrations/*.sql) ;;
    *) continue ;;
  esac
  case "$f" in
    *$'\n'*) echo "path contains a newline, refusing: $f" >&2; exit 3 ;;
  esac
  mode="$(git ls-tree -z "$HEAD_SHA" -- "$f" | tr '\0' '\n' | cut -d' ' -f1)"
  case "$mode" in
    100644|100755) ;;
    *) printf '%s\n' "$f"; continue ;;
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
