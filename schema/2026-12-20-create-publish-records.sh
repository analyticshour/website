#!/usr/bin/env bash
# deploy-production: d1
# Schema change 2026-12-20: publish_records, the publish script's write records
# (#11; decision 0005; Tim, Dec 20: in D1, not in import/.work).
#
# Not an EmDash collection: only publish/episode.ts reads and writes it, through
# Cloudflare's D1 API (wrangler locally), so it lives outside the seed and
# EmDash's schema API, and this script creates it with wrangler (docs/decisions/
# 0001, Dec 14 addendum). One row per episode the script made. Kept in the same
# database as the content it describes, so a D1 restore point takes both back
# together. EmDash's own backups don't copy it (only ec_* and _emdash_* tables);
# D1 Time Travel does.
#
#   key          "episode-<number>", or "bonus-<slug>" for a bonus episode
#   entry_id     the episode's EmDash id
#   record       the write record, JSON (publish/lib/record.ts, WriteRecord):
#                hashes of what the script wrote, the ids of the links, Last Calls
#                and sponsor links it made, the status it set, its runs
#   updated_at   ISO 8601, UTC
#
# Additive. Run it before the first publish/episode.ts run on that database.
#
# Usage, from the site/ directory (needs its node_modules):
#   CLOUDFLARE_API_TOKEN=$(security find-generic-password -s aph-cloudflare-d1-token -w) \
#     ../schema/2026-12-20-create-publish-records.sh aph-site-staging
#   ../schema/2026-12-20-create-publish-records.sh aph-site-staging --local   # wrangler dev's database
# The token needs D1 edit on the account. It is not printed. Take a restore
# point (wrangler d1 time-travel info <db>) before running it remotely.
# A rerun changes nothing.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[[ $# -ge 1 && $# -le 2 ]] || die "usage: $0 <d1-database-name> [--local]"
DB="$1"
[[ "$DB" =~ ^[a-z0-9-]+$ ]] || die "database name must be like aph-site-staging"
WHERE="--remote"
if [[ $# -eq 2 ]]; then
	[[ "$2" == "--local" ]] || die "second argument can only be --local"
	WHERE="--local"
fi
[[ -f package.json && -d node_modules/wrangler ]] || die "run this from the site directory"
[[ "$WHERE" == "--local" || -n "${CLOUDFLARE_API_TOKEN:+x}" ]] || die "CLOUDFLARE_API_TOKEN is not set"

export NODE_NO_WARNINGS=1

d1() { npx --no-install wrangler d1 execute "$DB" "$WHERE" --yes --command "$1"; }

show() {
	echo "== publish_records ($1)"
	d1 "SELECT type, name, sql FROM sqlite_schema WHERE tbl_name = 'publish_records' ORDER BY type DESC, name"
}

show before

d1 "CREATE TABLE IF NOT EXISTS publish_records (
	key TEXT PRIMARY KEY NOT NULL CHECK (key GLOB 'episode-[0-9]*' OR key GLOB 'bonus-*'),
	entry_id TEXT NOT NULL,
	record TEXT NOT NULL CHECK (json_valid(record)),
	updated_at TEXT NOT NULL
);"

show after
