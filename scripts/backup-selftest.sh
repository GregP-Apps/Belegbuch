#!/usr/bin/env bash
# Repeatable local test of scripts/backup.sh and scripts/restore.sh. NO real Supabase, NO real Drive:
#   - a throw-away local PostgreSQL (like supabase/tests/run-local.sh) holds the "production" database
#   - scripts/test-support/mock-supabase.mjs stands in for the Supabase REST + Storage interface
#   - rclone writes into a local folder instead of Google Drive
# It runs the backup three times, breaks things on purpose, restores into a second empty database
# and compares table contents and file checksums.
#
#   scripts/backup-selftest.sh      (needs PostgreSQL 16 server binaries, rclone, node, jq, curl)
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo="$here/.."
bin=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
[ -x "$bin/initdb" ] || { echo "PostgreSQL server binaries not found (set PGBIN)"; exit 2; }
command -v rclone >/dev/null || { echo "rclone not found"; exit 2; }
for t in node jq curl psql pg_dump sha256sum; do command -v "$t" >/dev/null || { echo "$t not found"; exit 2; }; done

tmp=$(mktemp -d)
port=${PGPORT:-54330}
mock_a=${MOCK_PORT_A:-18081}   # the "production" project
mock_b=${MOCK_PORT_B:-18082}   # the new project the restore goes into
KEY_A=sb_secret_selftest_new_style_key   # like the new keys: sent on the apikey header only
KEY_B=eyJselftest.service.jwt-style-key   # looks like the old JWT keys: sent on both headers
if [ "$(id -u)" = 0 ]; then chown postgres "$tmp"; as_pg() { runuser -u postgres -- "$@"; }; else as_pg() { "$@"; }; fi
pids=()
cleanup() {
  for p in "${pids[@]:-}"; do [ -z "$p" ] || kill "$p" 2>/dev/null || true; done
  as_pg "$bin/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

passes=0
pass() { passes=$((passes + 1)); echo "PASS  $*"; }
fail() { echo "FAIL  $*" >&2; exit 1; }
check() { # description, command... : the command must succeed, otherwise the whole test stops
  local d=$1; shift
  if "$@"; then pass "$d"; else fail "$d"; fi
}
quiet() { "$@" >/dev/null; }
file_count() { find "$1" -type f | wc -l; }
sums() { (cd "$1" && find . -type f -exec sha256sum {} + | sort -k2); }
expect_fail() { # description, command... : the command must exit non-zero
  local d=$1; shift
  if "$@" >"$tmp/out.txt" 2>&1; then cat "$tmp/out.txt"; fail "$d (it succeeded)"; fi
  pass "$d (exit non-zero: $(tail -1 "$tmp/out.txt" | cut -c1-110))"
}

as_pg "$bin/initdb" -D "$tmp/data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
as_pg "$bin/pg_ctl" -D "$tmp/data" -o "-p $port -k $tmp -c listen_addresses=''" -w -l "$tmp/log" start >/dev/null
export PGOPTIONS="-c client_min_messages=warning"
psql_() { psql -X -q -h "$tmp" -p "$port" -U postgres -v ON_ERROR_STOP=1 "$@"; }
url() { echo "postgresql://postgres@/$1?host=$tmp&port=$port"; }
echo "== server: $("$bin/postgres" --version); client pg_dump: $(pg_dump --version); $(rclone version | head -1)"

make_db() { # name, with-roles(1/0)
  psql_ -d postgres -c "create database $1" >/dev/null
  if [ "$2" = 1 ]; then psql_ -d "$1" -f "$repo/supabase/tests/stub.sql" >/dev/null
  else sed '/^create role/d' "$repo/supabase/tests/stub.sql" | psql_ -d "$1" >/dev/null; fi
  psql_ -d "$1" -f "$here/test-support/auth-extra.sql" >/dev/null
  for f in 0001_schema 0002_policies 0003_seed; do psql_ -d "$1" -f "$repo/supabase/migrations/$f.sql" >/dev/null; done
}
echo "== production database: migrations + users + receipts (through the app's own functions)"
make_db prod 1
psql_ -d prod -f "$here/test-support/seed-source.sql" >/dev/null
psql_ -d prod -At -c "select 'receipts', count(*) from public.receipts union all select 'audit_log', count(*) from public.audit_log union all select 'auth.users', count(*) from auth.users"

echo "== files in the stand-in bucket"
bucket="$tmp/bucket-a"
mkfile() { mkdir -p "$(dirname "$bucket/$1")"; head -c "$2" /dev/urandom >"$bucket/$1"; }
mkfile receipts/11111111-1111-4111-8111-111111111111/1.jpg 20011
mkfile receipts/11111111-1111-4111-8111-111111111111/2.pdf 30022
mkfile receipts/22222222-2222-4222-8222-222222222222/1.jpg 4096
mkfile receipts/33333333-3333-4333-8333-333333333333/1.pdf 777
mkfile documents/55555555-5555-4555-8555-555555555555.pdf 12345
mkdir -p "$tmp/bucket-b"
node "$here/test-support/mock-supabase.mjs" "$mock_a" "$bucket" "$KEY_A" >/dev/null & pids+=($!)
node "$here/test-support/mock-supabase.mjs" "$mock_b" "$tmp/bucket-b" "$KEY_B" >/dev/null & pids+=($!)
for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$mock_a/" && break; sleep 0.1; done

drive="$tmp/drive"; mkdir -p "$drive"
run_backup() { # date, extra env assignments...
  local d=$1; shift
  env SUPABASE_DB_URL="$(url prod)" STORAGE_SOURCE=supabase SUPABASE_URL="http://127.0.0.1:$mock_a" \
    SUPABASE_SERVICE_ROLE_KEY="$KEY_A" BACKUP_DEST="$drive" BACKUP_DATE="$d" SB_LIST_LIMIT=2 "$@" \
    "$here/backup.sh"
}

echo; echo "== backup 1 (first run: everything is new; listing pages of 2 objects exercise paging + folders)"
run_backup 2026-01-01 | tee "$tmp/b1.txt"
check "backup 1 reported success" grep -q "BACKUP OK" "$tmp/b1.txt"
check "dump exists, non-empty, gunzips" bash -c "test -s '$drive/db/belegbuch-2026-01-01.sql.gz' && gzip -t '$drive/db/belegbuch-2026-01-01.sql.gz'"
check "5 bucket objects are in files/ (nested folders kept)" test "$(file_count "$drive/files")" = 5
sums "$bucket" >"$tmp/sums-a.txt"
check "checksums of files in the Drive folder equal the bucket" diff -q "$tmp/sums-a.txt" <(sums "$drive/files")
check "service key does not appear in the output" bash -c "! grep -q '$KEY_A' '$tmp/b1.txt'"

echo; echo "== backup 2 (next day: one new file; the old ones must not be copied or touched)"
mkfile receipts/22222222-2222-4222-8222-222222222222/2.jpg 5555
before=$(stat -c %Y "$drive/files/receipts/11111111-1111-4111-8111-111111111111/1.jpg")
sleep 1.1
run_backup 2026-01-02 | tee "$tmp/b2.txt"
check "backup 2 copied exactly the one new file" grep -q "6 im Speicher, 6 im Drive, 1 neu kopiert" "$tmp/b2.txt"
check "an existing Drive file was not rewritten" test "$before" = "$(stat -c %Y "$drive/files/receipts/11111111-1111-4111-8111-111111111111/1.jpg")"

echo; echo "== never delete on the Drive side; retention only touches db/belegbuch-*.sql.gz"
rm "$bucket/receipts/33333333-3333-4333-8333-333333333333/1.pdf"        # deleted in the app's bucket
echo "keep me" >"$drive/db/notes.txt"                                     # foreign file next to the dumps
run_backup 2026-01-03 KEEP_DUMPS=2 | tee "$tmp/b3.txt"
check "file deleted in the bucket is still in the Drive folder" test -f "$drive/files/receipts/33333333-3333-4333-8333-333333333333/1.pdf"
check "the extra Drive file is reported, not an error" grep -q "Hinweis: Im Drive liegen 1 Datei" "$tmp/b3.txt"
run_backup 2026-01-04 KEEP_DUMPS=2 >/dev/null
check "only the newest 2 dumps remain (KEEP_DUMPS=2)" bash -c "test \"\$(ls '$drive/db' | grep -c '^belegbuch-.*\.sql\.gz\$')\" = 2 && test -f '$drive/db/belegbuch-2026-01-04.sql.gz' && test ! -f '$drive/db/belegbuch-2026-01-01.sql.gz' && test ! -f '$drive/db/belegbuch-2026-01-02.sql.gz'"
check "foreign file in db/ untouched" test -f "$drive/db/notes.txt"
check "files/ untouched by retention (6 files)" test "$(file_count "$drive/files")" = 6
cp "$drive/files/receipts/33333333-3333-4333-8333-333333333333/1.pdf" "$bucket/receipts/33333333-3333-4333-8333-333333333333/1.pdf"   # put it back

echo; echo "== things that must make the job fail"
expect_fail "wrong service key" run_backup 2026-01-05 SUPABASE_SERVICE_ROLE_KEY=wrong
expect_fail "unreachable database" run_backup 2026-01-05 SUPABASE_DB_URL="postgresql://postgres@/nodb?host=$tmp&port=$port"
expect_fail "Google Drive destination without credentials" run_backup 2026-01-05 BACKUP_DEST=gdrive:
truncate -s 100 "$drive/files/receipts/22222222-2222-4222-8222-222222222222/1.jpg"
expect_fail "a Drive file with the wrong size is detected" run_backup 2026-01-05
cp "$bucket/receipts/22222222-2222-4222-8222-222222222222/1.jpg" "$drive/files/receipts/22222222-2222-4222-8222-222222222222/1.jpg"
check "after repairing the file the backup succeeds again" quiet run_backup 2026-01-05
expect_fail "invalid backup date" run_backup "x;rm"

echo; echo "== the same script with a local folder as storage source (STORAGE_SOURCE=dir)"
check "dir source works (6 files, 4 dumps)" quiet run_backup 2026-01-06 STORAGE_SOURCE=dir STORAGE_DIR="$bucket" KEEPALIVE_REST=0

echo; echo "== restore into a second, empty database (migrations only, no users)"
make_db restored 0
latest=$(ls "$drive"/db/belegbuch-*.sql.gz | sort | tail -1)
echo "dump: $(basename "$latest")"
env TARGET_DB_URL="$(url restored)" DUMP="$latest" FILES_DIR="$drive/files" STORAGE_TARGET=supabase \
  SUPABASE_URL="http://127.0.0.1:$mock_b" SUPABASE_SERVICE_ROLE_KEY="$KEY_B" SB_LIST_LIMIT=2 \
  "$here/restore.sh" | tee "$tmp/r1.txt"
check "restore reported success" grep -q "RESTORE OK" "$tmp/r1.txt"

echo; echo "== compare production and restored database"
tables=$(psql_ -d prod -At -c "select 'public.' || tablename from pg_tables where schemaname='public' order by 1" && echo auth.users && echo auth.identities)
all_equal=1
for t in $tables; do
  q="select count(*) || ' rows, md5 ' || coalesce(md5(string_agg(x::text, E'\n' order by x::text)), '-') from (select * from $t) x"
  a=$(psql_ -d prod -At -c "$q"); b=$(psql_ -d restored -At -c "$q")
  if [ "$a" = "$b" ]; then printf '  %-24s %s\n' "$t" "$a"; else printf '  %-24s DIFFERENT\n    prod:     %s\n    restored: %s\n' "$t" "$a" "$b"; all_equal=0; fi
done
check "every table: same row count and same content checksum" test "$all_equal" = 1
seq() { psql_ -d "$1" -At -c "select last_value from public.receipts_seq_no_seq"; }
check "sequence receipts_seq_no_seq carried over ($(seq prod))" test "$(seq prod)" = "$(seq restored)"
check "all $(file_count "$tmp/bucket-b") files in the new bucket have the checksum of the Drive copy" diff <(sums "$drive/files") <(sums "$tmp/bucket-b")
as_viktor() { psql_ -d "$1" -At <<'SQL' | grep '^Viktor'
set role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-4000-8000-000000000003', false) \g /dev/null
select 'Viktor sees ' || count(*) || ' receipts, ' || (select count(*) from public.audit_log) || ' audit entries, ' || (select count(*) from public.payers) || ' payers' from public.receipts;
SQL
}
echo "  prod:     $(as_viktor prod)"; echo "  restored: $(as_viktor restored)"
check "the access rules give Viktor the same view on the restored data" test "$(as_viktor prod)" = "$(as_viktor restored)"
expect_fail "a second restore into the now non-empty database is refused" env TARGET_DB_URL="$(url restored)" DUMP="$latest" "$here/restore.sh"
expect_fail "a restore without the migrations is refused" bash -c "psql -X -q -h '$tmp' -p $port -U postgres -d postgres -c 'create database bare' && TARGET_DB_URL='$(url bare)' DUMP='$latest' '$here/restore.sh'"

echo; echo "ALL $passes CHECKS PASSED"
