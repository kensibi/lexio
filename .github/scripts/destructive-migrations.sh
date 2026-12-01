#!/usr/bin/env bash
# Print pending supabase migration files that contain destructive statements.
# Usage: destructive-migrations.sh BASE_SHA HEAD_SHA   (run from the repo root)
# BASE_SHA may be empty: then every migration at HEAD is checked (fail closed).
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 BASE_SHA HEAD_SHA" >&2
  exit 2
fi

BASE_SHA="$1"
HEAD_SHA="$2"
PATTERN='DROP TABLE|DROP COLUMN|DROP SCHEMA'

if ! git rev-parse --verify --quiet "${HEAD_SHA}^{commit}" >/dev/null; then
  echo "HEAD_SHA is not a commit: $HEAD_SHA" >&2
  exit 2
fi

if [ -n "$BASE_SHA" ] && git merge-base --is-ancestor "$BASE_SHA" "$HEAD_SHA" 2>/dev/null; then
  files="$(git diff --name-only --diff-filter=AM "$BASE_SHA" "$HEAD_SHA" -- 'supabase/migrations/*.sql')"
else
  echo "::warning::No usable base deployment; checking every migration" >&2
  files="$(git ls-tree -r --name-only "$HEAD_SHA" -- supabase/migrations | grep '\.sql$' || true)"
fi

while IFS= read -r f; do
  [ -n "$f" ] || continue
  if git show "$HEAD_SHA:$f" | grep -qiE "$PATTERN"; then
    echo "$f"
  fi
done <<<"$files"
exit 0
