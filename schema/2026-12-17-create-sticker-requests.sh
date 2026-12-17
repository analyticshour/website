#!/usr/bin/env bash
# deploy-production: d1
# Schema change 2026-12-17: sticker_requests, the Request a Sticker form's
# own D1 table (#75; docs/decisions/README.md, section Request a Sticker).
#
# Not an EmDash collection: the site Worker writes it directly, so it lives
# outside the seed and EmDash's schema API, and this script creates it with
# wrangler (docs/decisions/0001, Dec 14 addendum). One row per request.
# Requests hold home addresses. They are kept until someone asks for theirs to
# be deleted; an admin deletes it from the list at /sticker-requests/.
# EmDash's own backups don't copy this table (they copy only ec_* and _emdash_*
# tables); D1 Time Travel keeps a deleted row for up to 30 days.
#
#   id               UUID
#   name, email      as typed
#   address          the postal address, as it goes on the envelope (line breaks kept)
#   podcast_stickers, analyst_stickers   how many of each kind, 0 to 5 (at
#                    least one in all: the form checks that)
#   submitted_at     ISO 8601, UTC
#   test             1 when FORM_WEBHOOK_TEST isn't "false" (staging), else 0
#   sent_at          when an admin marked the stickers sent; NULL until then
#
# The two quantity columns came a day later than the table; where the table
# already exists without them (staging), the script adds them.
#
# Additive. Run it before deploying the code that uses it. Row type:
# site/src/utils/sticker-requests.ts (StickerRequestRow).
#
# Usage, from the site/ directory (needs its node_modules):
#   CLOUDFLARE_API_TOKEN=$(security find-generic-password -s aph-cloudflare-d1-token -w) \
#     ../schema/2026-12-17-create-sticker-requests.sh aph-site-staging
#   ../schema/2026-12-17-create-sticker-requests.sh aph-site-staging --local   # wrangler dev's database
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
command -v jq >/dev/null || die "jq is required"

# Adds a column unless the table has it. $1 = name, $2 = its definition.
ensure_column() {
	local has
	has="$(npx --no-install wrangler d1 execute "$DB" "$WHERE" --yes --json \
		--command "SELECT count(*) AS n FROM pragma_table_info('sticker_requests') WHERE name = '$1'" | jq -r '.[0].results[0].n')"
	case "$has" in
		1) echo "== sticker_requests.$1 already there" ;;
		0) echo "== adding sticker_requests.$1"; d1 "ALTER TABLE sticker_requests ADD COLUMN $1 $2" ;;
		*) die "couldn't read sticker_requests' columns" ;;
	esac
}

show() {
	echo "== sticker_requests ($1)"
	d1 "SELECT type, name, sql FROM sqlite_schema WHERE tbl_name = 'sticker_requests' ORDER BY type DESC, name"
}

show before

d1 "CREATE TABLE IF NOT EXISTS sticker_requests (
	id TEXT PRIMARY KEY NOT NULL,
	name TEXT NOT NULL,
	email TEXT NOT NULL,
	address TEXT NOT NULL,
	podcast_stickers INTEGER NOT NULL DEFAULT 0 CHECK (podcast_stickers BETWEEN 0 AND 5),
	analyst_stickers INTEGER NOT NULL DEFAULT 0 CHECK (analyst_stickers BETWEEN 0 AND 5),
	submitted_at TEXT NOT NULL,
	test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1)),
	sent_at TEXT
);
CREATE INDEX IF NOT EXISTS sticker_requests_submitted ON sticker_requests (submitted_at);"

ensure_column podcast_stickers "INTEGER NOT NULL DEFAULT 0 CHECK (podcast_stickers BETWEEN 0 AND 5)"
ensure_column analyst_stickers "INTEGER NOT NULL DEFAULT 0 CHECK (analyst_stickers BETWEEN 0 AND 5)"

show after
