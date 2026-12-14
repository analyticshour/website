#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-11: create the "episodes" collection and its fields.
# Replaces posts.legacy_path (2026-11-30-add-legacy-path.sh, now superseded):
# the old WordPress path lives on episodes.legacy_path instead.
#
# Fields (all optional):
#   legacy_path        string        "Old WordPress URL path"
#   episode_number     number
#   audio_url          string
#   show_notes         portableText  (rich text)
#   featured_image     image
#   photo_credit       string
#   transcript         portableText  (rich text)
#   transcript_source  string        one of: legacy_machine, runbook, none
#                                    (emdash 1.7 has no choice/select type)
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-11-create-episodes.sh https://preview.example.com
#
# The token needs the schema:read and schema:write scopes. It is read from the
# EMDASH_TOKEN environment variable only: never pass it with --token, because
# command-line arguments are visible to other processes. A local dev server
# (localhost / 127.0.0.1) needs no token.
#
# Optional: EMDASH_HEADERS (e.g. Cloudflare Access service-token headers) is
# passed through untouched to the emdash CLI, which reads it from the
# environment. This script never prints it.
#
# Safe to rerun: the collection and each field are created only if missing.
# Back up the target database before running this against production.
set -euo pipefail

COLLECTION="episodes"
COLLECTION_LABEL="Episodes"
COLLECTION_LABEL_SINGULAR="Episode"
# Not settable through the emdash 1.7.1 CLI, so not applied here: supports
# (preview, search, seo beyond the default drafts, revisions) and urlPattern
# ("/{year}/{month}/{day}/{slug}/" for episodes created on the new site).
# labelSingular is set on create only: there is no CLI command to change it
# on an existing collection. seed.json holds the full definition; on an
# existing database, set these in the admin's Content Types screen per the
# exception in docs/decisions/0001-schema-changes-through-prs.md.

# slug|type|label  ("string" is single-line; "text" would be a multi-line textarea)
FIELDS=(
  "legacy_path|string|Old WordPress URL path"
  "episode_number|number|Episode number"
  "audio_url|string|Audio URL"
  "show_notes|portableText|Show notes"
  "featured_image|image|Featured image"
  "photo_credit|string|Photo credit"
  "transcript|portableText|Transcript"
  "transcript_source|string|Transcript source (legacy_machine, runbook, none)"
)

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

# Silence Node's "SQLite is an experimental feature" warning.
export NODE_NO_WARNINGS=1
em() { npx --no-install emdash "$@" --url "$URL"; }

collection_exists() {
  em schema list --json | jq -e --arg c "$COLLECTION" \
    '(if type == "array" then . else (.collections // .items // []) end)
     | any(.[]; .slug == $c)' >/dev/null
}

# Under `set -e` a failed fetch stops the script, so an auth or network error
# can never look like "field missing".
get_schema() { em schema get "$COLLECTION" --json; }

print_schema() {  # $1 = label, $2 = schema JSON (empty = collection missing)
  echo "== $COLLECTION schema on $URL ($1) =="
  if [[ -z "$2" ]]; then echo "  (collection does not exist)"; return; fi
  jq -r '.fields[] | "  \(.slug)\t\(.type)\t\(if .required then "required" else "optional" end)\t\(.label)"' <<<"$2" \
    | column -t -s $'\t'
}

has_field() { jq -e --arg f "$1" 'any(.fields[]; .slug == $f)' <<<"$2" >/dev/null; }

# A failed `schema list` must stop the script, not read as "missing".
em schema list --json >/dev/null
if collection_exists; then
  before="$(get_schema)"
else
  before=""
fi
print_schema "before" "$before"

changed=0
if [[ -z "$before" ]]; then
  echo "== creating collection $COLLECTION (\"$COLLECTION_LABEL\", singular \"$COLLECTION_LABEL_SINGULAR\") =="
  em schema create "$COLLECTION" --label "$COLLECTION_LABEL" \
    --label-singular "$COLLECTION_LABEL_SINGULAR" --json >/dev/null
  changed=1
fi
current="$(get_schema)"

for spec in "${FIELDS[@]}"; do
  IFS='|' read -r slug type label <<<"$spec"
  if has_field "$slug" "$current"; then
    echo "== $COLLECTION.$slug already exists; skipping =="
    continue
  fi
  echo "== adding $COLLECTION.$slug ($type, optional, label \"$label\") =="
  em schema add-field "$COLLECTION" "$slug" --type "$type" --label "$label" --json >/dev/null
  changed=1
done

after="$(get_schema)"
for spec in "${FIELDS[@]}"; do
  IFS='|' read -r slug _ _ <<<"$spec"
  has_field "$slug" "$after" || die "$COLLECTION.$slug is not in the schema after running"
done
print_schema "after" "$after"
[[ $changed -eq 1 ]] && echo "== done: schema changed ==" || echo "== done: nothing to change =="
