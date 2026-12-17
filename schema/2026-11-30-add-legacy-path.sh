#!/usr/bin/env bash
# deploy-production: skip
# SUPERSEDED by 2026-12-11-create-episodes.sh. Do not run.
# 2026-12-17-remove-posts-legacy-path.sh removes the field again (#53).
# posts.legacy_path is not used: episodes live in their own collection, and
# episodes.legacy_path replaces this field.
#
# Schema change 2026-11-30: add optional field posts.legacy_path
# ("Old WordPress URL path") to hold each episode's old /YYYY/MM/DD/slug/ path.
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-11-30-add-legacy-path.sh https://preview.example.com
#
# The token needs the schema:read and schema:write scopes. It is read from the
# EMDASH_TOKEN environment variable only: never pass it with --token, because
# command-line arguments are visible to other processes.
#
# Safe to rerun: if the field already exists, the script changes nothing.
# Back up the target database before running this against production.
set -euo pipefail

COLLECTION="posts"
FIELD="legacy_path"
TYPE="string"   # single-line text; "text" would be a multi-line textarea
LABEL="Old WordPress URL path"

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]]+$ ]] || die "site URL must start with http:// or https://"
# ${VAR:+x} tests presence without expanding the token (keeps it out of `bash -x`).
[[ -n "${EMDASH_TOKEN:+x}" ]] || die "EMDASH_TOKEN is not set"
export EMDASH_TOKEN
command -v jq >/dev/null || die "jq is required"
npx --no-install emdash --version >/dev/null 2>&1 \
  || die "emdash CLI not found; run this from the site directory"

# Silence Node's "SQLite is an experimental feature" warning.
export NODE_NO_WARNINGS=1
em() { npx --no-install emdash "$@" --url "$URL"; }

# Fetch the collection schema as JSON. Under `set -e` a failed fetch stops the
# script here, so an auth or network error can never look like "field missing".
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
  exit 0
fi

echo "== adding $COLLECTION.$FIELD ($TYPE, optional, label \"$LABEL\") =="
em schema add-field "$COLLECTION" "$FIELD" --type "$TYPE" --label "$LABEL" --json >/dev/null

after="$(get_schema)"
has_field "$after" || die "add-field succeeded but $COLLECTION.$FIELD is not in the schema"
print_schema "after" "$after"
