#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-11: add the required field episodes.title (string,
# label "Title"). 2026-12-11-create-episodes.sh created the collection without
# a title field; posts define title as an ordinary field the same way.
#
# Not settable through the emdash 1.7.1 CLI: "searchable" (posts.title has it).
# `schema add-field` takes only --type, --label and --required.
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-11-add-episode-title.sh https://preview.example.com
#
# The token needs the schema:read and schema:write scopes. It is read from the
# EMDASH_TOKEN environment variable only: never pass it with --token, because
# command-line arguments are visible to other processes. A local dev server
# (localhost / 127.0.0.1) needs no token. EMDASH_HEADERS (e.g. Cloudflare
# Access service-token headers) is passed through untouched; never printed.
#
# Run it before importing episodes: a required field added to a collection
# that already has entries leaves those entries without a title.
#
# Safe to rerun: if the field already exists, the script changes nothing.
# Back up the target database before running this against production.
set -euo pipefail

COLLECTION="episodes"
FIELD="title"
TYPE="string"
LABEL="Title"

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]]+$ ]] || die "site URL must start with http:// or https://"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?(/|$) ]] && is_local=1
# ${VAR:+x} tests presence without expanding the value (keeps it out of `bash -x`).
if [[ -n "${EMDASH_TOKEN:+x}" ]]; then
  export EMDASH_TOKEN
elif [[ $is_local -eq 0 ]]; then
  die "EMDASH_TOKEN is not set"
fi
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
command -v jq >/dev/null || die "jq is required"
npx --no-install emdash --version >/dev/null 2>&1 \
  || die "emdash CLI not found; run this from the site directory"

export NODE_NO_WARNINGS=1
em() { npx --no-install emdash "$@" --url "$URL"; }

# Under `set -e` a failed fetch stops the script, so an auth or network error
# (or a missing collection) can never look like "field missing".
get_schema() { em schema get "$COLLECTION" --json; }

print_schema() {  # $1 = label, $2 = schema JSON
  echo "== $COLLECTION schema on $URL ($1) =="
  jq -r '.fields[] | "  \(.slug)\t\(.type)\t\(if .required then "required" else "optional" end)\t\(.label)"' <<<"$2" \
    | column -t -s $'\t'
}

has_field() { jq -e --arg f "$FIELD" 'any(.fields[]; .slug == $f)' <<<"$1" >/dev/null; }

before="$(get_schema)"
print_schema "before" "$before"

if has_field "$before"; then
  echo "== $COLLECTION.$FIELD already exists; skipping =="
  echo "== done: nothing to change =="
  exit 0
fi

echo "== adding $COLLECTION.$FIELD ($TYPE, required, label \"$LABEL\") =="
em schema add-field "$COLLECTION" "$FIELD" --type "$TYPE" --label "$LABEL" --required --json >/dev/null

after="$(get_schema)"
has_field "$after" || die "add-field succeeded but $COLLECTION.$FIELD is not in the schema"
print_schema "after" "$after"
echo "== done: schema changed =="
