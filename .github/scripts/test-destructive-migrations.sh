#!/usr/bin/env bash
# Local test for destructive-migrations.sh. Builds a throwaway git repo.
set -euo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/destructive-migrations.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
FAILS=0

g() { git -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false "$@"; }
mig() { # mig NAME CONTENT
  mkdir -p supabase/migrations
  printf '%s\n' "$2" >"supabase/migrations/$1"
}
commit() { g add -A >/dev/null && g commit -q -m "$1" && g rev-parse HEAD; }

check() { # check NAME EXPECTED ACTUAL
  if [ "$2" = "$3" ]; then
    echo "PASS: $1"
  else
    echo "FAIL: $1"
    echo "  expected: [$2]"
    echo "  actual:   [$3]"
    FAILS=$((FAILS + 1))
  fi
}

run() { (cd "$TMP/repo" && "$SCRIPT" "$@" 2>/dev/null); }

mkdir "$TMP/repo"
cd "$TMP/repo"
g init -q -b main .
mig 001_old.sql "DROP TABLE old_thing;"
mig 002_safe.sql "CREATE TABLE a (id int);"
BASE=$(commit base)

# Case 1: non-destructive addition
mig 003_safe.sql "CREATE TABLE b (id int);"
H1=$(commit c1)
check "1 non-destructive head yields nothing" "" "$(run "$BASE" "$H1")"

# Case 2: lowercase drop column added
mig 004_drop.sql "alter table a drop column id;"
H2=$(commit c2)
check "2 new lowercase drop column printed" "supabase/migrations/004_drop.sql" "$(run "$H1" "$H2")"

# Case 3: modified existing migration gains DROP TABLE
mig 003_safe.sql "CREATE TABLE b (id int); DROP TABLE b;"
H3=$(commit c3)
check "3 modified migration printed" "supabase/migrations/003_safe.sql" "$(run "$H2" "$H3")"

# Case 4: deleted migration not printed
git rm -q supabase/migrations/004_drop.sql
H4=$(commit c4)
check "4 deleted migration not printed" "" "$(run "$H3" "$H4")"

# Case 7: non-.sql ignored
mig 005_notes.md "DROP TABLE x;"
H7=$(commit c7)
check "7 non-sql ignored" "" "$(run "$H4" "$H7")"

# Case 5: empty base lists all destructive at HEAD
EXPECTED=$(printf '%s\n%s' "supabase/migrations/001_old.sql" "supabase/migrations/003_safe.sql")
check "5 empty base checks everything" "$EXPECTED" "$(run "" "$H7" | sort)"

# Case 6: base not an ancestor
g checkout -q -b side "$BASE"
mig 006_side.sql "select 1;"
SIDE=$(commit side)
g checkout -q main
check "6 non-ancestor base falls back to everything" "$EXPECTED" "$(run "$SIDE" "$H7" | sort)"

# Case 8: wrong arg count
set +e
(cd "$TMP/repo" && "$SCRIPT" "$H7" >/dev/null 2>&1)
RC=$?
set -e
check "8 wrong arg count exits 2" "2" "$RC"

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failure(s)"
  exit 1
fi
echo "All tests passed"
