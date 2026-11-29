#!/usr/bin/env bash
# Applies the three migrations to a throw-away local PostgreSQL (with stand-ins for Supabase's
# auth and storage schemas) and runs the SQL tests in this folder as different users.
# This tests the database rules only; it is NOT a test against a real Supabase project.
#
#   supabase/tests/run-local.sh            (needs PostgreSQL server binaries, e.g. postgresql-16)
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
migrations="$here/../migrations"
bin=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
[ -x "$bin/initdb" ] || { echo "PostgreSQL server binaries not found (set PGBIN)"; exit 2; }

tmp=$(mktemp -d)
port=${PGPORT:-54329}
if [ "$(id -u)" = 0 ]; then
  chown postgres "$tmp"
  as_pg() { runuser -u postgres -- "$@"; }
else
  as_pg() { "$@"; }
fi
cleanup() { as_pg "$bin/pg_ctl" -D "$tmp/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT

as_pg "$bin/initdb" -D "$tmp/data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
as_pg "$bin/pg_ctl" -D "$tmp/data" -o "-p $port -k $tmp -c listen_addresses=''" -w -l "$tmp/log" start >/dev/null
psql_() { psql -X -q -h "$tmp" -p "$port" -U postgres -v ON_ERROR_STOP=1 "$@" 2>&1; }

psql_ -d postgres -c "create database belegbuch" >/dev/null
echo "== server: $("$bin/postgres" --version)"
echo "== stub of Supabase auth/storage"
psql_ -d belegbuch -f "$here/stub.sql"
echo "== migrations (applied twice: they must be re-runnable)"
for pass in 1 2; do
  for f in 0001_schema 0002_policies 0003_seed; do
    echo "-- pass $pass: $f.sql"
    psql_ -d belegbuch -f "$migrations/$f.sql"
  done
done
echo "== tests"
for f in harness 05_users 10_access 20_receipts 30_storage 99_summary; do
  psql_ -d belegbuch -c '\o /dev/null' -f "$here/$f.sql" | sed -E 's/^psql:[^ ]+ NOTICE:  //'
done
