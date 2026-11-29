#!/usr/bin/env bash
# Belegbuch restore: loads a backup made by scripts/backup.sh into a NEW, EMPTY Supabase project.
# The step-by-step guide is docs/betrieb.md ("Wiederherstellung"). Prerequisite: in the new project the
# three migrations (supabase/migrations/0001..0003) have been run and NO user has been created yet.
#
# Settings (environment):
#   TARGET_DB_URL     Postgres connection string of the NEW project (Session pooler or direct)
#   DUMP              the db/belegbuch-YYYY-MM-DD.sql.gz file, downloaded from the Drive folder
#   FILES_DIR         (optional) the files/ folder, downloaded from the Drive folder; uploaded into bucket `files`
#   STORAGE_TARGET    supabase (default) | dir (a local folder standing in for the bucket; tests)
#   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   of the NEW project, for STORAGE_TARGET=supabase
#   STORAGE_DIR       for STORAGE_TARGET=dir
#   BUCKET (files), PSQL (psql), SB_LIST_LIMIT
# Refuses to run when the target already has users or receipts. Everything in the database happens in
# ONE transaction: either all rows are loaded and counted, or nothing changes.
set -euo pipefail
umask 077

die() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }
need() { [ -n "${!1:-}" ] || die "Die Einstellung $1 fehlt."; }

STORAGE_TARGET=${STORAGE_TARGET:-supabase}
BUCKET=${BUCKET:-files}
PSQL=${PSQL:-psql}
need TARGET_DB_URL; need DUMP
[ -f "$DUMP" ] || die "Die Sicherungsdatei gibt es nicht: $DUMP"
gzip -t "$DUMP" || die "Die Sicherungsdatei ist kein gültiges gzip."
if [ -n "${FILES_DIR:-}" ]; then
  [ -d "$FILES_DIR" ] || die "FILES_DIR ist kein Ordner."
  case $STORAGE_TARGET in
    supabase) need SUPABASE_URL; need SUPABASE_SERVICE_ROLE_KEY ;;
    dir) need STORAGE_DIR; [ -d "$STORAGE_DIR" ] || die "STORAGE_DIR ist kein Ordner." ;;
    *) die "STORAGE_TARGET muss supabase oder dir sein." ;;
  esac
fi
for tool in "$PSQL" gzip awk jq sha256sum; do command -v "$tool" >/dev/null || die "Programm fehlt: $tool"; done
if [ "${STORAGE_TARGET}" = supabase ] && [ -n "${FILES_DIR:-}" ]; then
  # shellcheck source=lib/supabase-storage.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib/supabase-storage.sh"
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
TAB=$(printf '\t')
sql() { "$PSQL" -X -q -At -v ON_ERROR_STOP=1 --dbname="$TARGET_DB_URL" "$@"; }

# --- 1. is the target ready and empty? ------------------------------------------------------------------
[ "$(sql -c "select to_regclass('public.receipts') is not null and to_regclass('public.profiles') is not null")" = t ] ||
  die "Im Ziel fehlen die Tabellen. Zuerst die drei SQL-Dateien aus supabase/migrations/ ausführen."
[ "$(sql -c "select count(*) from auth.users")" = 0 ] ||
  die "Im Ziel gibt es schon Benutzer. Die Wiederherstellung braucht ein Projekt ohne Benutzer."
[ "$(sql -c "select count(*) from public.receipts")" = 0 ] ||
  die "Im Ziel gibt es schon Belege. Die Wiederherstellung braucht ein leeres Projekt."
say "Ziel ist bereit (Tabellen vorhanden, keine Benutzer, keine Belege)."

# --- 2. what the dump contains (rows per table, counted in the dump itself) -------------------------------
expected="$WORK/expected.tsv"
gzip -dc "$DUMP" | awk '
  /^COPY [a-z_.]+ / { t = $2; n = 0; inside = 1; next }
  inside && /^\\\.$/ { print t "\t" n; inside = 0; next }
  inside { n++ }' >"$expected"
[ "$(wc -l <"$expected")" -ge 5 ] || die "Die Sicherung enthält ungewöhnlich wenige Tabellen."
grep -q "^auth.users${TAB}" "$expected" || die "In der Sicherung fehlen die Anmeldedaten."

# --- 3. load, in one transaction ------------------------------------------------------------------------
# Triggers of the app's tables are switched off while loading (audit and "needs a line" checks would
# otherwise fire for every old row and write new audit entries); foreign keys stay checked.
cat >"$WORK/pre.sql" <<'SQL'
do $$
declare t text;
begin
  for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' loop
    execute 'alter table ' || t || ' disable trigger user';
  end loop;
end $$;
-- remove the starting data of 0003 (and anything else in public); the backup brings its own copy
do $$
declare l text;
begin
  select string_agg(format('%I.%I', schemaname, tablename), ', ') into l from pg_tables where schemaname = 'public';
  execute 'truncate table ' || l;
end $$;
SQL
cat >"$WORK/post.sql" <<'SQL'
select pg_catalog.set_config('search_path', 'public, pg_catalog', false);
do $$
declare t text;
begin
  for t in select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public' loop
    execute 'alter table ' || t || ' enable trigger user';
  end loop;
end $$;
SQL
say "Lade die Datenbank-Sicherung ..."
{ cat "$WORK/pre.sql"; gzip -dc "$DUMP"; cat "$WORK/post.sql"; } |
  "$PSQL" -X -q -v ON_ERROR_STOP=1 --single-transaction --dbname="$TARGET_DB_URL" -f - >/dev/null ||
  die "Das Einspielen ist fehlgeschlagen. Es wurde nichts verändert (alles in einer Transaktion)."

# --- 4. count what is in the database now and compare with the dump --------------------------------------
say "Zeilen je Tabelle (Sicherung / jetzt in der Datenbank):"
bad=0
while IFS="$TAB" read -r t n; do
  now=$(sql -c "select count(*) from $t")
  if [ "$now" = "$n" ]; then mark=ok; else mark=ABWEICHUNG; bad=1; fi
  printf '  %-26s %8s / %-8s %s\n' "$t" "$n" "$now" "$mark"
done <"$expected"
[ "$bad" = 0 ] || die "Die Zeilenzahlen stimmen nicht überein."
[ "$(sql -c "select count(*) from public.profiles p join auth.users u on u.id = p.id")" = "$(sql -c "select count(*) from public.profiles")" ] ||
  die "Nicht jedes Profil hat ein Anmeldekonto."
say "Datenbank wiederhergestellt."

# --- 5. files ---------------------------------------------------------------------------------------------
if [ -z "${FILES_DIR:-}" ]; then
  say "Keine Dateien angegeben (FILES_DIR). Die Belegbilder fehlen noch."
  exit 0
fi

mime_of() {
  case "${1##*.}" in
    jpg | jpeg | JPG | JPEG) echo image/jpeg ;;
    png | PNG) echo image/png ;;
    webp) echo image/webp ;;
    gif) echo image/gif ;;
    heic | heif) echo image/heic ;;
    pdf | PDF) echo application/pdf ;;
    *) echo application/octet-stream ;;
  esac
}

local_list="$WORK/local.tsv"
(cd "$FILES_DIR" && find . -type f -printf '%P\t%s\n') | LC_ALL=C sort >"$local_list"
say "Lade $(wc -l <"$local_list") Datei(en) in den Speicher ..."
while IFS="$TAB" read -r name _size; do
  case $name in /* | *..*) die "Unzulässiger Dateiname: $name" ;; esac
  case $STORAGE_TARGET in
    dir)
      mkdir -p "$STORAGE_DIR/$(dirname "$name")"
      cp -- "$FILES_DIR/$name" "$STORAGE_DIR/$name"
      ;;
    supabase)
      sb_curl -X POST -H "Content-Type: $(mime_of "$name")" -H 'x-upsert: false' \
        --data-binary "@$FILES_DIR/$name" "$SB_STORAGE/object/$BUCKET/$(sb_encode_path "$name")" -o /dev/null ||
        die "Hochladen fehlgeschlagen: $name"
      ;;
  esac
done <"$local_list"

# verify: the target holds every file with the same size
remote_list="$WORK/remote.tsv"
case $STORAGE_TARGET in
  dir) (cd "$STORAGE_DIR" && find . -type f -printf '%P\t%s\n') ;;
  supabase) sb_list "" ;;
esac | LC_ALL=C sort >"$remote_list"
if ! diff -q "$local_list" "$remote_list" >/dev/null; then
  diff "$local_list" "$remote_list" | head -20 >&2 || true
  die "Dateien im Speicher stimmen nicht mit den hochgeladenen überein."
fi

# verify: every file the database refers to exists
referenced="$WORK/referenced.txt"
sql -c "select path from public.receipt_files union select file_path from public.documents order by 1" >"$referenced"
cut -f1 "$remote_list" | LC_ALL=C sort >"$WORK/remote-names.txt"
missing=$(LC_ALL=C comm -23 <(LC_ALL=C sort "$referenced") "$WORK/remote-names.txt" || true)
if [ -n "$missing" ]; then
  printf 'Die Datenbank verweist auf Dateien, die in der Sicherung fehlen:\n%s\n' "$missing" >&2
  die "$(printf '%s\n' "$missing" | wc -l) Datei(en) fehlen."
fi
say "Dateien wiederhergestellt: $(wc -l <"$remote_list") im Speicher, alle $(wc -l <"$referenced") Verweise der Datenbank gefunden."
say "RESTORE OK."
