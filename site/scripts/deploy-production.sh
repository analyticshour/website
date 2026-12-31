#!/usr/bin/env bash
# Promote to production (#47; docs/decisions/0002-production-promote.md).
#
# The only way code reaches production. Workers Builds deploys staging only.
# From a clean checkout of main that matches origin/main, it installs the
# lockfile's dependencies (npm ci), clears old build output, then:
#   1. prints a D1 Time Travel restore point for aph-production;
#   2. runs every schema/ script not yet applied to production, in date (file
#      name) order, recording each in the aph_schema_runs table in production's
#      D1 once it succeeds;
#   3. builds with CLOUDFLARE_ENV=production and runs wrangler deploy (the
#      "production" environment in wrangler.jsonc: Worker aph-site-production).
# Episode search is checked before the scripts, after each one and after the
# deploy (scripts/check-search.ts; docs/decisions/0003-site-search.md). If search
# worked and a script turned it off, the run stops before deploying.
# Content (episodes, page edits) is entered in the production admin and is
# never deployed.
#
# Usage, from site/ (npm passes the flags through after --):
#   npm run deploy:production                    # schema scripts, then deploy
#   npm run deploy:production -- --dry-run       # list what would run; build; wrangler deploy --dry-run
#   npm run deploy:production -- --schema-only   # schema scripts only (cutover import order)
#   npm run deploy:production -- --first-deploy  # once: creates the Worker with workers.dev off
#
# --first-deploy runs only the scripts marked "d1" (the site isn't set up yet,
# so EmDash's API can't be reached; the setup wizard gives it the model from
# seed.json, and --schema-only runs the rest afterwards). It refuses if the
# Worker already exists.
#
# With ACCESS_EXPECTED=1 (until cutover, Dec 18), a deploy refused unless the
# workers.dev address answered without credentials with a redirect to a
# Cloudflare Access sign-in. Since cutover ACCESS_EXPECTED=0: no such check.
#
# Each schema script carries a "# deploy-production: <how>" line:
#   skip                 never run (superseded)
#   seed                 already in seed.json when production was created
#                        (SEED_BASELINE): recorded as applied, never run. Only
#                        for scripts dated on or before SEED_BASELINE
#   d1                   argument: the D1 database name; CLOUDFLARE_API_TOKEN
#   site-schema          argument: the site URL; EMDASH_TOKEN = schema token
#   site-content         argument: the site URL; EMDASH_TOKEN = content/media token
#   site-schema-content  as site-schema, plus EMDASH_CONTENT_TOKEN = content/media token
# A script without that line stops the run before anything is changed.
# Scripts run in file-name order: two on the same date must be named so they
# sort in the order they are meant to run.
#
# Credentials come from the macOS keychain (docs/credentials.md) straight into
# environment variables, only when a script that needs them is pending. They
# are never printed. Don't run this with bash -x.

set -euo pipefail

# Since cutover (Dec 18, docs/production.md, launch checklist): the site is
# analyticshour.io, with no Access in front of it.
SITE_URL="https://analyticshour.io"
ACCESS_EXPECTED=0
# The day production was created from seed.json. A "seed" script after it
# would never reach production, so it stops the run.
SEED_BASELINE="2026-12-14"
DB="aph-production"
WORKER="aph-site-production"
LEDGER="aph_schema_runs"

die() { echo "error: $*" >&2; exit 1; }
stage_start() { STAGE="$1"; STAGE_T0=$SECONDS; echo; echo "== $1"; }
stage_end() { echo "-- $STAGE: $((SECONDS - STAGE_T0))s"; }

MODE=deploy
DRY_RUN=0
for arg in "$@"; do
	case "$arg" in
		--dry-run) DRY_RUN=1 ;;
		--schema-only) MODE=schema-only ;;
		--first-deploy) MODE=first-deploy ;;
		*) die "unknown option $arg (see the top of $0)" ;;
	esac
done

cd "$(dirname "$0")/.."
[[ -f package.json && -f package-lock.json ]] || die "run this from site/ (npm run deploy:production)"
[[ -z "${CLOUDFLARE_ENV:-}" || "${CLOUDFLARE_ENV}" == production ]] || die "CLOUDFLARE_ENV is set to something other than production"
export NODE_NO_WARNINGS=1
SCHEMA_DIR=../schema

# --- Preflight: only merged code from main ships ---------------------------
stage_start "preflight"
# A dry run changes nothing, so it only warns: it can check a branch before merge.
must() { if [[ $DRY_RUN -eq 1 ]]; then echo "warning (dry run): $*"; else die "$*"; fi; }
[[ "$(git branch --show-current)" == main ]] || must "not on main"
[[ -z "$(git status --porcelain)" ]] || must "the working tree has changes; production ships only what is merged"
git fetch --quiet origin main
[[ "$(git rev-parse HEAD)" == "$(git rev-parse origin/main)" ]] || must "this checkout is not the same as origin/main (pull first)"
COMMIT="$(git rev-parse --short HEAD)"
# An older npm ignores the safety settings in .npmrc without a word (#95).
NPM_VERSION="$(npm --version)"
IFS=. read -r NPM_MAJOR NPM_MINOR _ <<<"$NPM_VERSION"
(( NPM_MAJOR > 11 || (NPM_MAJOR == 11 && NPM_MINOR >= 17) )) ||
	must "npm is $NPM_VERSION, and site/.npmrc needs 11.17 or later: run npm install -g npm@11.21.3, then try again"
# The lockfile's dependencies, as Workers Builds gives staging, for both the
# schema scripts (emdash's client) and the build.
npm ci --no-audit --no-fund --loglevel=error
# Before the schema scripts, not only in the build after them: one of the tests
# refuses a script that could switch site search off.
npm test --silent >/dev/null 2>&1 || die "npm test fails: run it to see why"
# An earlier local build leaves a redirect (.wrangler/deploy) to its own
# config, which wrangler would follow instead of env.production.
rm -rf dist .wrangler/deploy
echo "commit $COMMIT, mode $MODE$([[ $DRY_RUN -eq 1 ]] && echo ' (dry run)')"

# The Cloudflare token, read once. ${VAR:+x} tests presence without expanding it.
CLOUDFLARE_API_TOKEN="$(security find-generic-password -s aph-cloudflare-production-token -w 2>/dev/null)" ||
	die "keychain item aph-cloudflare-production-token not found"
[[ -n "${CLOUDFLARE_API_TOKEN:+x}" ]] || die "keychain item aph-cloudflare-production-token is empty"
export CLOUDFLARE_API_TOKEN

wr() { npx --no-install wrangler "$@"; }

# Cloudflare Access headers for requests to the site, read once (not printed).
# Not on --first-deploy: there is no site to ask yet.
ACCESS_HEADERS=""
if [[ $ACCESS_EXPECTED -eq 1 && $MODE != first-deploy ]]; then
	ACCESS_ID="$(security find-generic-password -s aph-production-access-id -w 2>/dev/null)" || die "keychain item aph-production-access-id not found"
	ACCESS_SECRET="$(security find-generic-password -s aph-production-access-secret -w 2>/dev/null)" || die "keychain item aph-production-access-secret not found"
	ACCESS_HEADERS="CF-Access-Client-Id: $ACCESS_ID"$'\n'"CF-Access-Client-Secret: $ACCESS_SECRET"
	unset ACCESS_ID ACCESS_SECRET
fi

# Does /search/ work on the site? Sets SEARCH to works, off or unknown, and
# SEARCH_HELP to what to do about it.
check_search() {
	local rc=0
	EMDASH_HEADERS="$ACCESS_HEADERS" node --experimental-strip-types scripts/check-search.ts "$SITE_URL" || rc=$?
	case $rc in
		0) SEARCH=works; SEARCH_HELP="" ;;
		1) SEARCH=off; SEARCH_HELP='See "to fix it" above.' ;;
		*) SEARCH=unknown; SEARCH_HELP="The site could not be asked, so search may be fine: open $SITE_URL/search/?q=attribution and look before changing anything." ;;
	esac
}

d1() { wr d1 execute "$DB" --remote --yes --json --command "$1"; }

worker_exists() {
	# wrangler deployments list fails for a Worker that doesn't exist.
	# Any other failure (network, token) stops the run rather than guessing.
	local out
	if out="$(CLOUDFLARE_ENV=production wr deployments list --json 2>&1)"; then return 0; fi
	grep -q "code: 10007" <<<"$out" && return 1
	die "couldn't check whether $WORKER exists (wrangler deployments list failed)"
}
if worker_exists; then
	[[ $MODE != first-deploy ]] || die "$WORKER already exists: --first-deploy is only for creating it"
else
	# Production is created once, with --first-deploy (Dec 14).
	[[ $MODE == first-deploy ]] || die "$WORKER doesn't exist yet: run --first-deploy, then the setup in docs/production.md"
fi
if [[ $MODE == deploy && $ACCESS_EXPECTED -eq 1 ]]; then
	# No credentials sent. Only a redirect to Cloudflare Access will do: a page
	# means anyone can see the site (and, before setup, claim it), and a 404
	# (workers.dev still off) would be switched on by this deploy, unprotected.
	read -r code location < <(curl -s -o /dev/null --max-time 20 -w '%{http_code} %{redirect_url}\n' "$SITE_URL/" || echo "000 -")
	if [[ "$code" == 30[23] && "$location" == https://*.cloudflareaccess.com/* ]]; then
		echo "$SITE_URL is behind Cloudflare Access"
	else
		must "$SITE_URL answered $code ${location:-} without credentials, not a Cloudflare Access sign-in: Access must be in front of it and workers.dev on before a deploy (docs/production.md)"
	fi
fi

stage_end

# --- Restore point --------------------------------------------------------
if [[ $DRY_RUN -eq 0 ]]; then
	stage_start "restore point"
	# Undoes D1 only (EmDash's model, content, users, the ledger), not media in R2.
	wr d1 time-travel info "$DB" | grep -E "bookmark|restore" || die "couldn't read a Time Travel bookmark for $DB"
	echo "taken at $(date -u +%Y-%m-%dT%H:%M:%SZ)"
	stage_end
fi

# --- Which schema scripts are pending -------------------------------------
stage_start "schema scripts: what is pending"
# The ledger table: one row per script applied to production. Its creation is
# the only write a dry run skips here; a missing table means nothing applied.
if [[ $DRY_RUN -eq 0 ]]; then
	d1 "CREATE TABLE IF NOT EXISTS $LEDGER (script TEXT PRIMARY KEY NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT NOT NULL, git_commit TEXT NOT NULL)" >/dev/null
	applied_json="$(d1 "SELECT script, sha256, applied_at FROM $LEDGER")" || die "couldn't read $LEDGER"
else
	has_ledger="$(d1 "SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name = '$LEDGER'" | jq -r '.[0].results[0].n')" ||
		die "couldn't read $DB"
	if [[ "$has_ledger" == 1 ]]; then
		applied_json="$(d1 "SELECT script, sha256, applied_at FROM $LEDGER")" || die "couldn't read $LEDGER"
	else
		applied_json='[{"results":[]}]'
	fi
fi

pending=()
pending_how=()
baseline=()
for path in "$SCHEMA_DIR"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-*.sh; do
	name="$(basename "$path")"
	[[ "$name" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9-]+\.sh$ ]] || die "unexpected schema script name: $name"
	how="$(sed -nE 's/^# deploy-production: ([a-z0-9-]+)$/\1/p' "$path" | head -1)"
	case "$how" in
		skip | seed | d1 | site-schema | site-content | site-schema-content) ;;
		"") die "$name has no '# deploy-production: <how>' line (see the top of $0)" ;;
		*) die "$name: unknown deploy-production value '$how'" ;;
	esac
	sha="$(shasum -a 256 "$path" | cut -d' ' -f1)"
	recorded="$(jq -r --arg s "$name" '.[0].results[] | select(.script == $s) | "\(.sha256) \(.applied_at)"' <<<"$applied_json")"
	if [[ -n "$recorded" ]]; then
		[[ "${recorded%% *}" == "$sha" ]] ||
			die "$name changed after it was applied to production (${recorded#* }). A script that has run on production must not change: add a new dated script instead"
		continue
	fi
	[[ "$how" == skip ]] && continue
	if [[ "$how" == seed ]]; then
		[[ ! "${name:0:10}" > "$SEED_BASELINE" ]] ||
			die "$name is marked seed but is dated after $SEED_BASELINE, when production was created: mark it with how to run it"
		baseline+=("$name")
		continue
	fi
	if [[ $MODE == first-deploy && "$how" != d1 ]]; then
		echo "later (after the setup wizard, with --schema-only): $name"
		continue
	fi
	pending+=("$name")
	pending_how+=("$how")
done
if [[ ${#baseline[@]} -gt 0 ]]; then
	echo "already in seed.json, to record as applied without running: ${#baseline[@]} script(s)"
fi
if [[ ${#pending[@]} -eq 0 ]]; then
	echo "none to run"
else
	for i in "${!pending[@]}"; do echo "pending: ${pending[$i]} (${pending_how[$i]})"; done
fi
stage_end

# --- Record the scripts seed.json already covers -------------------------
# Not on --first-deploy: they are only true once the setup wizard has applied
# the seed.
if [[ $DRY_RUN -eq 0 && $MODE != first-deploy && ${#baseline[@]} -gt 0 ]]; then
	stage_start "record seed.json baseline"
	for name in "${baseline[@]}"; do
		sha="$(shasum -a 256 "$SCHEMA_DIR/$name" | cut -d' ' -f1)"
		d1 "INSERT INTO $LEDGER (script, sha256, applied_at, git_commit) VALUES ('$name', '$sha', '$(date -u +%Y-%m-%dT%H:%M:%SZ) (seed)', '$COMMIT')" >/dev/null
		echo "recorded $name (in seed.json)"
	done
	stage_end
fi

# --- Run the pending scripts ----------------------------------------------
need_site=0
for how in "${pending_how[@]+"${pending_how[@]}"}"; do [[ "$how" == site-* ]] && need_site=1; done
if [[ $DRY_RUN -eq 0 && $need_site -eq 1 ]]; then
	kc() { security find-generic-password -s "$1" -w 2>/dev/null; }
	SCHEMA_TOKEN="$(kc aph-production-emdash-token)" || die "keychain item aph-production-emdash-token not found"
	CONTENT_TOKEN="$(kc aph-production-emdash-media-token)" || die "keychain item aph-production-emdash-media-token not found"
	if [[ -n "${ACCESS_HEADERS:+x}" ]]; then export EMDASH_HEADERS="$ACCESS_HEADERS"; fi
fi

SEARCH=unknown
if [[ $MODE != first-deploy ]]; then
	stage_start "episode search, before"
	check_search
	stage_end
fi
SEARCH_BEFORE=$SEARCH
if [[ $SEARCH_BEFORE == unknown && $MODE != first-deploy && $DRY_RUN -eq 0 && ${#pending[@]} -gt 0 ]]; then
	die "couldn't check episode search, so a schema script could switch it off unnoticed. No script has run and nothing is deployed. Try again"
fi

if [[ $DRY_RUN -eq 0 && ${#pending[@]} -gt 0 ]]; then
	for i in "${!pending[@]}"; do
		name="${pending[$i]}"
		how="${pending_how[$i]}"
		stage_start "schema: $name"
		case "$how" in
			d1) "$SCHEMA_DIR/$name" "$DB" ;;
			site-schema) EMDASH_TOKEN="$SCHEMA_TOKEN" "$SCHEMA_DIR/$name" "$SITE_URL" ;;
			site-content) EMDASH_TOKEN="$CONTENT_TOKEN" "$SCHEMA_DIR/$name" "$SITE_URL" ;;
			site-schema-content) EMDASH_TOKEN="$SCHEMA_TOKEN" EMDASH_CONTENT_TOKEN="$CONTENT_TOKEN" "$SCHEMA_DIR/$name" "$SITE_URL" ;;
		esac
		sha="$(shasum -a 256 "$SCHEMA_DIR/$name" | cut -d' ' -f1)"
		d1 "INSERT INTO $LEDGER (script, sha256, applied_at, git_commit) VALUES ('$name', '$sha', '$(date -u +%Y-%m-%dT%H:%M:%SZ)', '$COMMIT')" >/dev/null
		echo "recorded $name"
		if [[ $SEARCH_BEFORE == works ]]; then
			check_search
			[[ $SEARCH == works ]] || die "episode search worked before $name and is now: $SEARCH. Stopped: nothing deployed, later scripts not run. $SEARCH_HELP Then run this again"
		fi
		stage_end
	done
fi
unset SCHEMA_TOKEN CONTENT_TOKEN EMDASH_HEADERS

[[ $MODE == schema-only ]] && { echo; echo "done: schema only, nothing deployed (${SECONDS}s)"; exit 0; }

# --- Build and deploy -----------------------------------------------------
stage_start "build (CLOUDFLARE_ENV=production)"
CLOUDFLARE_ENV=production npm run build
generated=dist/server/wrangler.json
[[ "$(jq -r .name "$generated")" == "$WORKER" ]] || die "the build's config isn't for $WORKER"
[[ "$(jq -r '.d1_databases[0].database_name' "$generated")" == "$DB" ]] || die "the build's config isn't bound to $DB"
if [[ $MODE == first-deploy ]]; then
	# Only the first deploy: workers.dev stayed off until Access protected it.
	# Redundant since cutover: wrangler.jsonc says false too.
	jq '.workers_dev = false' "$generated" >"$generated.tmp" && mv "$generated.tmp" "$generated"
fi
stage_end

stage_start "deploy $WORKER"
if [[ $DRY_RUN -eq 1 ]]; then
	wr deploy --dry-run
else
	# wrangler can ask "Would you like to continue?" (the Worker was changed in
	# the dashboard) and a "no" exits 0 without deploying: check it deployed.
	deploy_out="$(wr deploy 2>&1 | tee /dev/stderr)"
	grep -q "Current Version ID" <<<"$deploy_out" || die "wrangler didn't report a new version: nothing was deployed"
fi
stage_end

if [[ $DRY_RUN -eq 0 && $MODE != first-deploy ]]; then
	stage_start "episode search, after"
	check_search
	if [[ $SEARCH != works ]]; then
		[[ $SEARCH_BEFORE == works ]] && die "deployed, but episode search worked before and is now: $SEARCH. $SEARCH_HELP"
		echo "NOTE: episode search on $SITE_URL is: $SEARCH. $SEARCH_HELP"
	fi
	stage_end
fi

echo
echo "done in ${SECONDS}s: $WORKER at commit $COMMIT$([[ $DRY_RUN -eq 1 ]] && echo ' (dry run: nothing changed)')"
