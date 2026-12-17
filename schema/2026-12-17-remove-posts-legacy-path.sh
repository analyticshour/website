#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-17: remove the unused field posts.legacy_path (#53).
#
# 2026-11-30-add-legacy-path.sh added it to staging before episodes had their
# own collection; episodes.legacy_path replaced it and no code reads it.
# seed.json never had it, so production doesn't either: there this script
# prints the schema and changes nothing.
#
# remove-field drops the column and whatever it holds. Nothing reads it, so
# nothing is lost, but take a restore point first (docs/decisions/0001).
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-17-remove-posts-legacy-path.sh https://staging.example.com
#   ../schema/2026-12-17-remove-posts-legacy-path.sh http://localhost:4321     # dev bypass, no token
# The token needs schema:read and schema:write. It is read from EMDASH_TOKEN
# only, never --token. Neither variable is printed.
# A rerun changes nothing.
set -euo pipefail

COLLECTION="posts"
FIELD="legacy_path"

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]/]+$ ]] || die "site URL must be an origin like https://example.com"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]] && is_local=1
# ${VAR:+x} tests presence without expanding the token (keeps it out of `bash -x`).
[[ $is_local -eq 1 || -n "${EMDASH_TOKEN:+x}" ]] || die "EMDASH_TOKEN is not set"
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
command -v jq >/dev/null || die "jq is required"
npx --no-install emdash --version >/dev/null 2>&1 \
  || die "emdash CLI not found; run this from the site directory"

export NODE_NO_WARNINGS=1
em() { npx --no-install emdash "$@" --url "$URL"; }

# Under `set -e` a failed fetch stops the script here, so an auth or network
# error can never look like "field already gone".
get_schema() { em schema get "$COLLECTION" --json; }

print_schema() {  # $1 = label, $2 = schema JSON
  echo "== $COLLECTION schema on $URL ($1) =="
  jq -r '.fields[] | "  \(.slug)\t\(.type)\t\(if .required then "required" else "optional" end)\t\(.label)"' <<<"$2" \
    | column -t -s $'\t'
}

has_field() { jq -e --arg f "$FIELD" 'any(.fields[]; .slug == $f)' <<<"$1" >/dev/null; }

before="$(get_schema)"
print_schema "before" "$before"

if ! has_field "$before"; then
  echo "== $COLLECTION.$FIELD is not there; nothing to do =="
  exit 0
fi

echo "== removing $COLLECTION.$FIELD =="
em schema remove-field "$COLLECTION" "$FIELD" --json >/dev/null

after="$(get_schema)"
has_field "$after" && die "remove-field succeeded but $COLLECTION.$FIELD is still in the schema"
print_schema "after" "$after"
