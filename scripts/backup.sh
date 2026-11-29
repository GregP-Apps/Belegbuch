#!/usr/bin/env bash
# Belegbuch backup: database dump + copy of the storage bucket, both into a Drive folder via rclone.
# Run daily by .github/workflows/backup.yml; run locally by scripts/backup-selftest.sh.
#
# What ends up in the destination (BACKUP_DEST):
#   db/belegbuch-YYYY-MM-DD.sql.gz   data of schema `public` + the login rows (auth.users, auth.identities)
#   files/<bucket path>              every object of the bucket `files`; only new ones are added,
#                                    nothing is ever overwritten or deleted there
# The newest KEEP_DUMPS (30) dumps are kept; older dumps are deleted. files/ is never touched by that.
#
# NOT in the backup: the table definitions and policies (they are in supabase/migrations/, restore
# runs them first), Supabase project settings (sign-up switch, e-mail templates), the hosting.
#
# Settings (environment). Nothing secret is ever printed.
#   SUPABASE_DB_URL              Postgres connection string (the "Session pooler" one, see docs/betrieb.md)
#   STORAGE_SOURCE               supabase (default) | dir   (dir = a local folder standing in for the bucket; tests)
#   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   for STORAGE_SOURCE=supabase (also used for the keep-alive read)
#   STORAGE_DIR                  for STORAGE_SOURCE=dir
#   BACKUP_DEST                  rclone destination, default "gdrive:". Any rclone path works (a plain folder too).
#   GDRIVE_FOLDER_ID + GDRIVE_SERVICE_ACCOUNT_JSON   Drive access through a service account, or
#   GDRIVE_FOLDER_ID + GDRIVE_OAUTH_TOKEN [+ GDRIVE_OAUTH_CLIENT_ID, GDRIVE_OAUTH_CLIENT_SECRET]   through a Google login
#   KEEP_DUMPS (30), BUCKET (files), PG_DUMP (pg_dump), KEEPALIVE_REST (1 for supabase, else 0), BACKUP_DATE (today, UTC)
set -euo pipefail
umask 077

die() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
say() { printf '%s\n' "$*"; }
need() { [ -n "${!1:-}" ] || die "Die Einstellung $1 fehlt."; }

STORAGE_SOURCE=${STORAGE_SOURCE:-supabase}
BACKUP_DEST=${BACKUP_DEST:-gdrive:}
KEEP_DUMPS=${KEEP_DUMPS:-30}
BUCKET=${BUCKET:-files}
PG_DUMP=${PG_DUMP:-pg_dump}
DATE=${BACKUP_DATE:-$(date -u +%F)}
KEEPALIVE_REST=${KEEPALIVE_REST:-$([ "$STORAGE_SOURCE" = supabase ] && echo 1 || echo 0)}

[[ $DATE =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || die "BACKUP_DATE muss JJJJ-MM-TT sein."
[[ $KEEP_DUMPS =~ ^[1-9][0-9]*$ ]] || die "KEEP_DUMPS muss eine positive Zahl sein."
need SUPABASE_DB_URL
case $STORAGE_SOURCE in
  supabase) ;;
  dir) need STORAGE_DIR; [ -d "$STORAGE_DIR" ] || die "STORAGE_DIR ist kein Ordner." ;;
  *) die "STORAGE_SOURCE muss supabase oder dir sein." ;;
esac
for tool in rclone jq curl gzip "$PG_DUMP"; do command -v "$tool" >/dev/null || die "Programm fehlt: $tool"; done

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"; mkdir -p "$STAGE"
TAB=$(printf '\t')

# --- rclone: where to ---------------------------------------------------------------------------
export RCLONE_CONFIG="$WORK/rclone.conf"; : >"$RCLONE_CONFIG"
if [[ $BACKUP_DEST == gdrive:* ]]; then
  need GDRIVE_FOLDER_ID
  export RCLONE_CONFIG_GDRIVE_TYPE=drive
  export RCLONE_CONFIG_GDRIVE_SCOPE=drive
  export RCLONE_CONFIG_GDRIVE_ROOT_FOLDER_ID="$GDRIVE_FOLDER_ID"
  if [ -n "${GDRIVE_SERVICE_ACCOUNT_JSON:-}" ]; then
    export RCLONE_CONFIG_GDRIVE_SERVICE_ACCOUNT_CREDENTIALS="$GDRIVE_SERVICE_ACCOUNT_JSON"
  elif [ -n "${GDRIVE_OAUTH_TOKEN:-}" ]; then
    export RCLONE_CONFIG_GDRIVE_TOKEN="$GDRIVE_OAUTH_TOKEN"
    [ -z "${GDRIVE_OAUTH_CLIENT_ID:-}" ] || export RCLONE_CONFIG_GDRIVE_CLIENT_ID="$GDRIVE_OAUTH_CLIENT_ID"
    [ -z "${GDRIVE_OAUTH_CLIENT_SECRET:-}" ] || export RCLONE_CONFIG_GDRIVE_CLIENT_SECRET="$GDRIVE_OAUTH_CLIENT_SECRET"
  else
    die "Für Google Drive fehlt GDRIVE_SERVICE_ACCOUNT_JSON (oder GDRIVE_OAUTH_TOKEN)."
  fi
fi
DEST=${BACKUP_DEST%/}
[[ $BACKUP_DEST == *: ]] && DEST=$BACKUP_DEST   # "gdrive:" stays as it is
dest_path() { if [[ $DEST == *: ]]; then printf '%s%s' "$DEST" "$1"; else printf '%s/%s' "$DEST" "$1"; fi; }
rc() { rclone --retries 3 --low-level-retries 5 "$@"; }

# --- Supabase helpers (sb_curl, sb_list) --------------------------------------------------------
if [ "$STORAGE_SOURCE" = supabase ] || [ "$KEEPALIVE_REST" = 1 ]; then
  need SUPABASE_URL; need SUPABASE_SERVICE_ROLE_KEY
  SUPABASE_URL=${SUPABASE_URL%/}
  # shellcheck source=lib/supabase-storage.sh
  . "$(dirname "${BASH_SOURCE[0]}")/lib/supabase-storage.sh"
fi

# --- 0. keep-alive: a real read through the REST interface -----------------------------------------
if [ "$KEEPALIVE_REST" = 1 ]; then
  code=$(sb_curl -o /dev/null -w '%{http_code}' "$SUPABASE_URL/rest/v1/payers?select=id&limit=1") ||
    die "Supabase antwortet nicht (Projekt pausiert?)."
  [ "$code" = 200 ] || die "Lesezugriff über die REST-Schnittstelle ergab HTTP $code."
  say "Supabase erreichbar (REST-Lesezugriff ok)."
fi

# --- 1. database dump ---------------------------------------------------------------------------
say "Datenbank: $("$PG_DUMP" --version)"
dump_plain="$WORK/belegbuch-$DATE.sql"
{
  echo "-- Belegbuch backup $DATE (UTC). Data only: tables come from supabase/migrations/. Restore: docs/betrieb.md."
  echo "-- Section 1: login rows (auth.users, auth.identities). Section 2: schema public."
} >"$dump_plain"
"$PG_DUMP" --dbname="$SUPABASE_DB_URL" --data-only --no-owner --no-privileges --no-comments \
  --table=auth.users --table=auth.identities >>"$dump_plain" || die "Sicherung der Anmeldedaten fehlgeschlagen."
"$PG_DUMP" --dbname="$SUPABASE_DB_URL" --data-only --no-owner --no-privileges --no-comments \
  --schema=public >>"$dump_plain" || die "Sicherung der Datenbank fehlgeschlagen."

dump="$WORK/belegbuch-$DATE.sql.gz"
gzip -9 -c "$dump_plain" >"$dump"
rm -f "$dump_plain"

# Verify the dump before anything is uploaded.
[ -s "$dump" ] || die "Die Sicherungsdatei ist leer."
gzip -t "$dump" || die "Die Sicherungsdatei ist kein gültiges gzip."
markers="$WORK/markers.txt"
gzip -dc "$dump" | grep -aoE '^(-- PostgreSQL database dump complete|COPY [a-z_.]+ )' >"$markers" || true
[ "$(grep -c '^-- PostgreSQL database dump complete' "$markers")" -eq 2 ] ||
  die "Die Sicherung ist unvollständig (Endmarke fehlt)."
for t in auth.users public.profiles public.receipts public.receipt_files public.audit_log; do
  grep -qxF "COPY $t " "$markers" || die "In der Sicherung fehlt die Tabelle: $t"
done
dump_size=$(stat -c %s "$dump")

rc mkdir "$(dest_path db)"
rc copyto "$dump" "$(dest_path "db/belegbuch-$DATE.sql.gz")"
remote_size=$(rc lsf --files-only --format s "$(dest_path "db")" --include "belegbuch-$DATE.sql.gz" | head -1)
[ "$remote_size" = "$dump_size" ] || die "Die hochgeladene Sicherung hat eine andere Größe ($remote_size statt $dump_size)."
say "Datenbank-Sicherung hochgeladen: db/belegbuch-$DATE.sql.gz ($dump_size Bytes)."

# --- 2. storage bucket: only objects that are not in the destination yet ------------------------------
src="$WORK/src.tsv"
case $STORAGE_SOURCE in
  supabase) sb_list "" >"$src" ;;
  dir) (cd "$STORAGE_DIR" && find . -type f -printf '%P\t%s\n') >"$src" ;;
esac
LC_ALL=C sort -o "$src" "$src"
grep -q "${TAB}?\$" "$src" && die "Für ein Objekt fehlt die Größenangabe."
src_count=$(wc -l <"$src")

list_dest() { rc lsf -R --files-only --format ps --separator "$TAB" "$(dest_path files)" | LC_ALL=C sort; }
rc mkdir "$(dest_path files)"
dest="$WORK/dest.tsv"; list_dest >"$dest"

# objects missing in the destination (compared by path)
missing="$WORK/missing.tsv"
LC_ALL=C command join -t "$TAB" -v1 "$src" "$dest" >"$missing"
new_count=$(wc -l <"$missing")
while IFS="$TAB" read -r name size; do
  case $name in /* | *..*) die "Unzulässiger Dateiname im Speicher." ;; esac
  mkdir -p "$STAGE/$(dirname "$name")"
  case $STORAGE_SOURCE in
    dir) cp -- "$STORAGE_DIR/$name" "$STAGE/$name" ;;
    supabase)
      sb_curl -o "$STAGE/$name" "$SB_STORAGE/object/$BUCKET/$(sb_encode_path "$name")" || die "Datei konnte nicht geladen werden: $name"
      ;;
  esac
  [ "$(stat -c %s "$STAGE/$name")" = "$size" ] || die "Heruntergeladene Datei hat falsche Größe: $name"
done <"$missing"

if [ "$new_count" -gt 0 ]; then
  # copy never deletes; --ignore-existing never replaces a file that is already there
  rc copy --ignore-existing "$STAGE" "$(dest_path files)"
fi

# Verify: every object is in the destination with the same size.
list_dest >"$dest"
bad="$WORK/bad.tsv"
LC_ALL=C comm -23 "$src" "$dest" >"$bad"   # lines (path + size) of the bucket that are not in the Drive folder as they are
if [ -s "$bad" ]; then
  say "Fehlend oder mit anderer Größe (Pfad, Größe im Speicher):" >&2
  head -20 "$bad" >&2
  die "Die Datei-Sicherung ist nicht vollständig: $(wc -l <"$bad") Datei(en) fehlen oder weichen ab."
fi
dest_count=$(wc -l <"$dest")
say "Dateien: $src_count im Speicher, $dest_count im Drive, $new_count neu kopiert."
if [ "$dest_count" -gt "$src_count" ]; then
  say "Hinweis: Im Drive liegen $((dest_count - src_count)) Datei(en) mehr als im Speicher (dort gelöscht). Sie bleiben bewusst erhalten."
fi

# --- 3. retention: newest KEEP_DUMPS dumps stay, only db/belegbuch-*.sql.gz is ever deleted --------------
old=$(rc lsf --files-only "$(dest_path db)" | grep -E '^belegbuch-[0-9]{4}-[0-9]{2}-[0-9]{2}\.sql\.gz$' |
  LC_ALL=C sort -r | tail -n +"$((KEEP_DUMPS + 1))" || true)
deleted=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  rc deletefile "$(dest_path "db/$f")"
  deleted=$((deleted + 1))
done <<<"$old"
kept=$(rc lsf --files-only "$(dest_path db)" | grep -cE '^belegbuch-[0-9]{4}-[0-9]{2}-[0-9]{2}\.sql\.gz$' || true)
say "Aufbewahrung: $kept Datenbank-Sicherungen vorhanden, $deleted alte gelöscht (Grenze $KEEP_DUMPS)."

summary="Sicherung $DATE ok: Datenbank $dump_size Bytes, $src_count Dateien im Speicher ($new_count neu), $kept Datenbank-Sicherungen im Drive."
say "BACKUP OK. $summary"
if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '### Backup OK\n%s\n' "$summary" >>"$GITHUB_STEP_SUMMARY"; fi
