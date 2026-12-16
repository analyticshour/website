#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-15: make episodes searchable (#55;
# docs/decisions/0003-site-search.md).
#
#   episodes.title, episodes.show_notes, episodes.transcript: searchable on
#   episodes "Search" feature: off, until an admin ticks it (below)
#
# An admin then turns search on, once per site: Content Types > Episodes >
# tick Search > Save. That builds the index, and EmDash keeps it current from
# then on. A script can't do it: EmDash wants a token with the full admin scope.
# EmDash builds the index only when that box goes from unticked to ticked, and
# it is ticked already on staging and production with no index behind it. So
# this script unticks it, to leave the admin one step.
#
# Not settable through the emdash 1.7.1 CLI, so this uses EmDash's schema API
# through the emdash package's own client (docs/decisions/0001):
#   PUT /_emdash/api/schema/collections/episodes                {supports, hasSeo}
#   PUT /_emdash/api/schema/collections/episodes/fields/{slug}  {searchable: true}
#
# Run it before deploying the code that reads the index. Kept in step with
# site/seed/seed.json (a new site gets the index from the setup wizard).
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-15-episodes-searchable-fields.sh https://staging.example.com
#   ../schema/2026-12-15-episodes-searchable-fields.sh http://localhost:4321     # dev bypass, no token
# The token needs schema:read and schema:write. Neither variable is printed.
# A rerun changes nothing, also after an admin has turned search on.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]/]+$ ]] || die "site URL must be an origin like https://example.com"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]] && is_local=1
[[ $is_local -eq 1 || -n "${EMDASH_TOKEN:+x}" ]] || die "EMDASH_TOKEN is not set"
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
[[ -f package.json && -d node_modules/emdash ]] || die "run this from the site directory"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const FIELDS = { title: "string", show_notes: "portableText", transcript: "portableText" };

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
	if (!res.ok) fail(`${method} ${path}: HTTP ${res.status} ${json?.error?.code ?? ""} ${json?.error?.message ?? ""}`);
	return json?.data ?? json;
}
const PATH = "/schema/collections/episodes";
const get = async () => (await call("GET", `${PATH}?includeFields=true`)).item;
const searchable = (col, slug) => col.fields.find((f) => f.slug === slug)?.searchable === true;
function print(label, col) {
	console.log(`== episodes on ${url} (${label}) ==`);
	console.log(`  features: ${col.supports.join(", ")}; SEO ${col.hasSeo ? "on" : "off"}`);
	for (const slug of Object.keys(FIELDS)) console.log(`  ${slug.padEnd(11)} ${searchable(col, slug) ? "searchable" : "not searchable"}`);
}

const before = await get();
print("before", before);
for (const [slug, type] of Object.entries(FIELDS)) {
	const f = before.fields.find((x) => x.slug === slug);
	if (f?.type !== type) fail(`episodes.${slug} is ${f?.type ?? "missing"}, expected ${type}. Nothing changed.`);
}
const todo = Object.keys(FIELDS).filter((slug) => !searchable(before, slug));
if (!todo.length) {
	console.log("== all three fields are searchable already; done: nothing to change ==");
} else {
	// First the feature, so a run that stops halfway is finished by the next one.
	if (before.supports.includes("search")) {
		console.log('== unticking the "Search" feature, for an admin to tick ==');
		// hasSeo goes along because EmDash otherwise resets it from the supports list.
		await call("PUT", PATH, { supports: before.supports.filter((s) => s !== "search"), hasSeo: before.hasSeo });
	}
	for (const slug of todo) {
		console.log(`== episodes.${slug}: searchable ==`);
		await call("PUT", `${PATH}/fields/${slug}`, { searchable: true });
	}
	const after = await get();
	print("after", after);
	if (!Object.keys(FIELDS).every((slug) => searchable(after, slug)) || after.supports.includes("search") || after.hasSeo !== before.hasSeo) fail("the schema isn't as expected after running");
	console.log("== done: schema changed. Now an admin: Content Types > Episodes > tick Search > Save ==");
}
JS
