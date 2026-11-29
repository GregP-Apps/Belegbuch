# shellcheck shell=bash
# Shared by backup.sh and restore.sh (sourced, not run). Talks to the Supabase Storage REST interface
# with the service-role key. The key goes through stdin into curl: never onto a command line, never
# into a log. Needs: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BUCKET, and a `die` function.
#
# Endpoints (as used by supabase-js storage-js):
#   POST {url}/storage/v1/object/list/{bucket}   {prefix, limit, offset, sortBy}   -> [{name, id, metadata:{size}}]; folders have id null
#   GET  {url}/storage/v1/object/{bucket}/{path}
#   POST {url}/storage/v1/object/{bucket}/{path}  (upload)

SB_STORAGE="${SUPABASE_URL%/}/storage/v1"
SB_LIST_LIMIT=${SB_LIST_LIMIT:-1000}

# New-style keys (sb_secret_...) are not JWTs and go on the `apikey` header only; the old long
# service_role JWT (starts with "eyJ") is sent on both headers, as supabase-js does.
sb_curl() {
  {
    printf 'header = "apikey: %s"\n' "$SUPABASE_SERVICE_ROLE_KEY"
    case $SUPABASE_SERVICE_ROLE_KEY in
      eyJ*) printf 'header = "Authorization: Bearer %s"\n' "$SUPABASE_SERVICE_ROLE_KEY" ;;
    esac
  } | curl -fsS --retry 3 --retry-delay 2 --max-time 300 -K - "$@"
}

# URL-encodes every segment of a bucket path.
sb_encode_path() { jq -rn --arg p "$1" '$p | split("/") | map(@uri) | join("/")'; }

# Prints "path<TAB>size" for every object below $1 (a prefix ending in "/", or empty); recurses into folders.
sb_list() {
  local prefix=$1 offset=0 limit=$SB_LIST_LIMIT body page folders f n
  while :; do
    body=$(jq -nc --arg p "$prefix" --argjson l "$limit" --argjson o "$offset" \
      '{prefix:$p, limit:$l, offset:$o, sortBy:{column:"name", order:"asc"}}')
    page=$(sb_curl -X POST -H 'Content-Type: application/json' --data "$body" \
      "$SB_STORAGE/object/list/$BUCKET") || die "Liste des Speichers konnte nicht gelesen werden."
    jq -e 'type == "array"' >/dev/null <<<"$page" || die "Unerwartete Antwort der Speicher-Schnittstelle."
    jq -r --arg p "$prefix" '.[] | select(.id != null) | [($p + .name), (.metadata.size // "?" | tostring)] | @tsv' <<<"$page"
    folders=$(jq -r '.[] | select(.id == null) | .name' <<<"$page")
    while IFS= read -r f; do
      if [ -n "$f" ]; then sb_list "$prefix$f/"; fi
    done <<<"$folders"
    n=$(jq 'length' <<<"$page")
    if [ "$n" -lt "$limit" ]; then break; fi
    offset=$((offset + limit))
  done
}
