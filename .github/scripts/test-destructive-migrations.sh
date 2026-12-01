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

# ---- fix round 1 cases (fresh repo each) ----
newrepo() { rm -rf "$TMP/r2"; mkdir "$TMP/r2"; cd "$TMP/r2"; g init -q -b main .; }
run2() { (cd "$TMP/r2" && "$SCRIPT" "$@" 2>/dev/null); }

newrepo
mig 001_a.sql "create table x (id int);"
B=$(commit b)
g mv supabase/migrations/001_a.sql supabase/migrations/002_b.sql
printf 'drop table x;\n' >>supabase/migrations/002_b.sql
H=$(commit rename-edit)
check "9 rename plus edit adding DROP printed" "supabase/migrations/002_b.sql" "$(run2 "$B" "$H")"

newrepo
mig 001_a.sql "drop table x;"
B=$(commit b)
g mv supabase/migrations/001_a.sql supabase/migrations/002_b.sql
H=$(commit pure-rename)
check "10 pure rename of destructive file printed" "supabase/migrations/002_b.sql" "$(run2 "$B" "$H")"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
mig $'002_caf\303\251.sql' "DROP TABLE x;"
mig "003 spaced name.sql" "DROP TABLE y;"
H=$(commit odd-names)
EXP=$(printf '%s\n%s' "supabase/migrations/002_café.sql" "supabase/migrations/003 spaced name.sql")
check "11 non-ASCII and spaced names printed (diff)" "$EXP" "$(run2 "$B" "$H" | sort)"
check "12 non-ASCII and spaced names printed (fallback)" "$EXP" "$(run2 "" "$H" | sort)"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
{ echo "DROP TABLE big;"; head -c 1500000 /dev/zero | tr '\0' 'a'; echo; } >supabase/migrations/002_big.sql
H=$(commit big)
check "13 large file with DROP on line 1 printed" "supabase/migrations/002_big.sql" "$(run2 "$B" "$H")"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
mig 002_two.sql "DROP  TABLE x;"
printf 'DROP\tTABLE x;\n' >supabase/migrations/003_tab.sql
printf 'DROP\nTABLE x;\n' >supabase/migrations/004_nl.sql
H=$(commit ws)
EXP=$(printf '%s\n%s\n%s' supabase/migrations/002_two.sql supabase/migrations/003_tab.sql supabase/migrations/004_nl.sql)
check "14 whitespace variants printed" "$EXP" "$(run2 "$B" "$H" | sort)"

# git failure: a missing blob must make the script fail, not report nothing
newrepo
mig 001_a.sql "drop table x;"
H=$(commit z)
BLOB=$(git rev-parse "$H:supabase/migrations/001_a.sql")
rm -f ".git/objects/${BLOB%"${BLOB#??}"}/${BLOB#??}"
set +e
(cd "$TMP/r2" && "$SCRIPT" "" "$H" >/dev/null 2>&1)
RC=$?
set -e
if [ "$RC" -ne 0 ]; then echo "PASS: 15 git failure exits non-zero ($RC)"; else echo "FAIL: 15 git failure exited 0"; FAILS=$((FAILS + 1)); fi
set +e
(cd "$TMP/r2" && "$SCRIPT" "" "deadbeef" >/dev/null 2>&1)
RC=$?
set -e
check "16 unknown HEAD exits 2" "2" "$RC"
cd "$TMP/repo"

# ---- final review cases ----
newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
mig 002_a.sql "ALTER TABLE t DROP c;"
mig 003_b.sql "alter table t drop if exists c;"
printf 'ALTER TABLE t\n  DROP c;\n' >supabase/migrations/004_c.sql
mig 005_d.sql "TRUNCATE t;"
mig 006_e.sql "CREATE TABLE t (id int);"
mig 007_f.sql "alter table t alter column c set not null;"
H=$(commit drops)
EXP=$(printf '%s\n%s\n%s\n%s' supabase/migrations/002_a.sql supabase/migrations/003_b.sql supabase/migrations/004_c.sql supabase/migrations/005_d.sql)
check "17 bare DROP, DROP IF EXISTS, multi-line, TRUNCATE flagged; CREATE TABLE and ALTER COLUMN not" "$EXP" "$(run2 "$B" "$H" | sort)"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
mkdir -p supabase/snippets
echo "drop table x;" >supabase/snippets/drop.sql
ln -s ../snippets/drop.sql supabase/migrations/002_link.sql
H=$(commit symlink)
check "18 added symlink flagged (diff)" "supabase/migrations/002_link.sql" "$(run2 "$B" "$H")"
check "19 added symlink flagged (fallback)" "supabase/migrations/002_link.sql" "$(run2 "" "$H")"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
rm supabase/migrations/001_a.sql
ln -s ../elsewhere.sql supabase/migrations/001_a.sql
H=$(commit typechange)
check "20 regular file changed to symlink flagged" "supabase/migrations/001_a.sql" "$(run2 "$B" "$H")"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
mig $'002_a\nb.sql' "select 1;"
H=$(commit newline)
set +e
(cd "$TMP/r2" && "$SCRIPT" "$B" "$H" >/dev/null 2>&1)
RC=$?
set -e
if [ "$RC" -ne 0 ]; then echo "PASS: 21 newline in path exits non-zero ($RC)"; else echo "FAIL: 21 newline in path exited 0"; FAILS=$((FAILS + 1)); fi
cd "$TMP/repo"

newrepo
mig 001_a.sql "select 1;"
B=$(commit b)
mig 002_a.sql "ALTER TABLE t ADD x int,DROP y;"
mig 003_b.sql "alter table t add x int,drop column y;"
mig 004_c.sql "ALTER TABLE t /*c*/DROP y;"
mig 005_d.sql "ALTER TABLE t ADD dropped_at timestamptz;"
mig 006_e.sql "ALTER TABLE t RENAME COLUMN a TO b; SELECT 1;"
H=$(commit boundaries)
EXP=$(printf '%s\n%s\n%s' supabase/migrations/002_a.sql supabase/migrations/003_b.sql supabase/migrations/004_c.sql)
check "22 punctuation-bounded DROP flagged; dropped_at and RENAME not" "$EXP" "$(run2 "$B" "$H" | sort)"
cd "$TMP/repo"

if [ "$FAILS" -ne 0 ]; then
  echo "$FAILS failure(s)"
  exit 1
fi
echo "All tests passed"
