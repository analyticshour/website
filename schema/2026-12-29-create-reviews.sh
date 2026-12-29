#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-29: the "reviews" collection (#14), the listener reviews
# on the home page.
#
#   reviews (Reviews / Review), no public route of its own:
#     quote     text, required      the listener's exact words, or an excerpt
#     reviewer  string, required    the name the review was posted under
#     source    string, required    where it was posted (default "Apple Podcasts")
#     year      integer             the year it was posted
#     country   string              optional, for our records: not shown
#     active    boolean, default true   off = not shown on the site
#   Title column: reviewer. Supports drafts and revisions.
#
# Kept in step with site/seed/seed.json. The emdash 1.7.1 CLI can't make a
# collection without a public route or a default value, so this script calls
# EmDash's schema API through the emdash package's own client
# (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/schema/collections                 {slug, label, labelSingular, routable, supports}
#   POST /_emdash/api/schema/collections/reviews/fields  {slug, type, label, required, defaultValue}
#   PUT  /_emdash/api/schema/collections/reviews         {titleField}
#
# Additive. Until it has run, the home page shows no reviews and works as before.
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-29-create-reviews.sh https://preview.example.com
#
# The token needs the schema:read and schema:write scopes. It is read from the
# EMDASH_TOKEN environment variable only, never from an argument. A local dev
# server (localhost / 127.0.0.1) needs no token: it uses the dev bypass.
# EMDASH_HEADERS (e.g. Cloudflare Access service-token headers, newline-
# separated "Name: Value") is sent with every request; never printed.
#
# Safe to rerun: the collection and fields are created only if missing. An
# existing field that differs stops the script before anything changes. Back up
# the target database before running this against production.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]/]+$ ]] || die "site URL must be an origin like https://example.com"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]] && is_local=1
# ${VAR:+x} tests presence without expanding the value (keeps it out of `bash -x`).
if [[ -z "${EMDASH_TOKEN:+x}" && $is_local -eq 0 ]]; then
  die "EMDASH_TOKEN is not set"
fi
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
[[ -f package.json && -d node_modules/emdash ]] || die "run this from the site directory"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const REVIEWS = { slug: "reviews", label: "Reviews", labelSingular: "Review", routable: false, supports: ["drafts", "revisions"] };
const TITLE_FIELD = "reviewer";
const FIELDS = [
	{ slug: "quote", type: "text", label: "Quote (their exact words, up to about 35; … where you cut)", required: true },
	{ slug: "reviewer", type: "string", label: "Reviewer (the name on the review)", required: true },
	{ slug: "source", type: "string", label: "Where it was posted", required: true, defaultValue: "Apple Podcasts" },
	{ slug: "year", type: "integer", label: "Year it was posted", required: false },
	{ slug: "country", type: "string", label: "Country (for our records, not shown)", required: false },
	{ slug: "active", type: "boolean", label: "Active (shown on the site)", required: false, defaultValue: true },
];

const url = process.env.SCHEMA_URL;
const client = new EmDashClient({
	baseUrl: url,
	...(process.env.SCHEMA_LOCAL === "1" ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

function fail(msg) {
	console.error(`error: ${msg}`);
	process.exit(1);
}
async function call(method, path, body) {
	const res = await client.requestRaw(method, path, body);
	const type = res.headers.get("content-type") ?? "";
	if (!type.includes("json")) fail(`${method} ${path}: ${url} answered HTTP ${res.status} with ${type || "no content type"}, not the EmDash API`);
	const json = await res.json();
	if (res.status === 404 && method === "GET") return null;
	if (!res.ok) fail(`${method} ${path}: HTTP ${res.status} ${json?.error?.code ?? ""} ${json?.error?.message ?? ""}`);
	return json?.data?.item ?? json?.item;
}
const get = () => call("GET", "/schema/collections/reviews?includeFields=true");
const find = (col, slug) => col.fields.find((f) => f.slug === slug);

function print(label, col) {
	console.log(`== reviews on ${url} (${label}) ==`);
	if (!col) return console.log("  (collection does not exist)");
	console.log(`  routable: ${col.routable}  supports: ${JSON.stringify(col.supports)}  titleField: ${JSON.stringify(col.titleField ?? null)}`);
	for (const f of col.fields) console.log(`  ${f.slug.padEnd(14)} ${f.type.padEnd(8)} ${f.required ? "required" : "optional"}  ${f.label}${f.defaultValue == null ? "" : `  (default ${JSON.stringify(f.defaultValue)})`}`);
}
/** Stop if the collection or a field that exists differs from the spec. */
function check(col, when) {
	if (col.routable !== false) fail(`reviews exists with a public route. ${when}`);
	for (const want of FIELDS) {
		const have = find(col, want.slug);
		if (!have) continue;
		for (const k of ["type", "required", "defaultValue"]) {
			const [a, b] = [have[k] ?? null, want[k] ?? null];
			if (a !== b) fail(`reviews.${want.slug} has ${k} ${JSON.stringify(a)}, expected ${JSON.stringify(b)}. ${when}`);
		}
	}
}

const before = await get();
print("before", before);
if (before) check(before, "Nothing changed.");

let changed = false;
let col = before;
if (!col) {
	console.log("== creating collection reviews (no public route) ==");
	await call("POST", "/schema/collections", REVIEWS);
	changed = true;
	col = await get();
}
for (const field of FIELDS) {
	if (find(col, field.slug)) {
		console.log(`== reviews.${field.slug} already exists; skipping ==`);
		continue;
	}
	console.log(`== adding reviews.${field.slug} (${field.type}) ==`);
	await call("POST", "/schema/collections/reviews/fields", field);
	changed = true;
}
if ((col.titleField ?? null) !== TITLE_FIELD) {
	console.log(`== setting reviews titleField: ${TITLE_FIELD} ==`);
	await call("PUT", "/schema/collections/reviews", { titleField: TITLE_FIELD });
	changed = true;
}

const after = await get();
print("after", after);
if (!after) fail("reviews does not exist after running");
check(after, "Not as expected after running.");
for (const f of FIELDS) if (!find(after, f.slug)) fail(`reviews.${f.slug} is not in the schema after running`);
if (after.titleField !== TITLE_FIELD) fail("reviews titleField is not set after running");
console.log(changed ? "== done: schema changed ==" : "== done: nothing to change ==");
JS
