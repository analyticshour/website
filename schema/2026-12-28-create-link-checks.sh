#!/usr/bin/env bash
# deploy-production: d1
# Schema change 2026-12-28: link_checks and link_check_runs, the monthly link
# check's own D1 tables (#18; docs/decisions/0006-link-check.md).
#
# Not EmDash collections: only the site Worker reads and writes them, so they
# live outside the seed and EmDash's schema API, and this script creates them
# with wrangler (docs/decisions/0001, Dec 14 addendum). EmDash's own backups
# don't copy them (only ec_* and _emdash_* tables); D1 Time Travel does. Nothing
# in them has to be kept: emptied, the next run checks every link again.
#
# link_checks: one row per link of the public episodes.
#   link_id        the link's EmDash id
#   url            the address checked; a link edited since no longer matches
#   state          ok; suspect (a problem seen once); open (seen again a day
#                  later: waits for an answer at /link-check/); answered
#   stage          what is due: look, or archive (find an archived copy)
#   due_at         when it is due, ISO 8601, UTC; NULL when nothing is
#   tries          runs that started on it without a result
#   problem        dead, hijacked, moved, down or refused; NULL when it works
#   detail, final_url   what the last look found, and where the link led
#   first_seen, checked_at   when the problem was first seen; the last look
#   archive_url    the Internet Archive copy proposed
#   answer, answered_at   archive, text, address or fine; when it was given
#   answer_id      marks the rows one click answered
#   new_url        the address given, for the answer "address"
#   quiet_until    "fine" keeps the link out of the check until then
#   before         what the answer replaced in the link, JSON, for Undo
#
# link_check_runs: this month's run.
#   month          2027-01 (UTC)
#   started_at     when its links were queued; NULL if that failed
#   notified_at    when it finished, and the Slack message went if one was due
#   try_after      a failed start or Slack message is tried again after this
#
# Additive. Run it before deploying the code that uses it. Written and read by
# site/src/utils/link-check.ts.
#
# Usage, from the site/ directory (needs its node_modules):
#   CLOUDFLARE_API_TOKEN=$(security find-generic-password -s aph-cloudflare-d1-token -w) \
#     ../schema/2026-12-28-create-link-checks.sh aph-site-staging
#   ../schema/2026-12-28-create-link-checks.sh aph-site-staging --local   # wrangler dev's database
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
	echo "== link_checks and link_check_runs ($1)"
	d1 "SELECT type, name, sql FROM sqlite_schema WHERE tbl_name IN ('link_checks', 'link_check_runs') ORDER BY type DESC, name"
}

show before

d1 "CREATE TABLE IF NOT EXISTS link_checks (
	link_id TEXT PRIMARY KEY NOT NULL,
	url TEXT NOT NULL,
	state TEXT NOT NULL CHECK (state IN ('ok', 'suspect', 'open', 'answered')),
	stage TEXT NOT NULL CHECK (stage IN ('look', 'archive')),
	due_at TEXT,
	tries INTEGER NOT NULL DEFAULT 0,
	problem TEXT CHECK (problem IN ('dead', 'hijacked', 'moved', 'down', 'refused')),
	detail TEXT,
	final_url TEXT,
	first_seen TEXT,
	checked_at TEXT,
	archive_url TEXT,
	answer TEXT CHECK (answer IN ('archive', 'text', 'address', 'fine')),
	answer_id TEXT,
	answered_at TEXT,
	new_url TEXT,
	quiet_until TEXT,
	before TEXT CHECK (before IS NULL OR json_valid(before))
);
CREATE INDEX IF NOT EXISTS link_checks_due ON link_checks (due_at) WHERE due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS link_checks_state ON link_checks (state);
CREATE TABLE IF NOT EXISTS link_check_runs (
	month TEXT PRIMARY KEY NOT NULL,
	started_at TEXT,
	notified_at TEXT,
	try_after TEXT
);"

show after
