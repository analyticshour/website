#!/usr/bin/env bash
# deploy-production: d1
# Schema change 2026-12-14: topic_submissions, the Propose a Topic form's
# own D1 table (#51; docs/decisions/README.md, section Propose a Topic).
#
# Not an EmDash collection: the site Worker writes it directly, so it lives
# outside the seed and EmDash's schema API, and this script creates it with
# wrangler. One row per form submission, saved before it is posted to the
# Topic Manager, so an outage there delays a submission instead of losing it.
# Rows are kept indefinitely (decided Dec 14).
#
#   id               the submissionId sent to the Topic Manager (UUID)
#   name, email, topic, description, possible_guests (nullable)
#   submitted_at     ISO 8601, UTC
#   test             1 when sent with test: true (staging), else 0
#   status           pending | delivered | rejected (400 from the Topic Manager)
#   attempts, next_attempt_at, last_error   retry state; last_error holds an
#                    HTTP status or error name, never the submission
#   delivered_at     when the Topic Manager answered 200 or 201
#
# A table the Worker owns, not an EmDash collection: see the Dec 14 addendum
# in docs/decisions/0001-schema-changes-through-prs.md.
#
# Additive. Run it before deploying the code that uses it. Row type:
# site/src/utils/topic-submissions.ts (TopicSubmissionRow).
#
# Usage, from the site/ directory (needs its node_modules):
#   CLOUDFLARE_API_TOKEN=$(security find-generic-password -s aph-cloudflare-d1-token -w) \
#     ../schema/2026-12-14-create-topic-submissions.sh aph-site-staging
#   ../schema/2026-12-14-create-topic-submissions.sh aph-site-staging --local   # wrangler dev's database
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
	echo "== topic_submissions ($1)"
	d1 "SELECT type, name, sql FROM sqlite_schema WHERE tbl_name = 'topic_submissions' ORDER BY type DESC, name"
}

show before

d1 "CREATE TABLE IF NOT EXISTS topic_submissions (
	id TEXT PRIMARY KEY NOT NULL,
	name TEXT NOT NULL,
	email TEXT NOT NULL,
	topic TEXT NOT NULL,
	description TEXT NOT NULL,
	possible_guests TEXT,
	submitted_at TEXT NOT NULL,
	test INTEGER NOT NULL DEFAULT 0 CHECK (test IN (0, 1)),
	status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'rejected')),
	attempts INTEGER NOT NULL DEFAULT 0,
	next_attempt_at TEXT NOT NULL,
	last_error TEXT,
	delivered_at TEXT
);
CREATE INDEX IF NOT EXISTS topic_submissions_due ON topic_submissions (status, next_attempt_at);"

show after
