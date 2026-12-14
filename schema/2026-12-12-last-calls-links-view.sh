#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-12: last_calls.links, the other end of links.last_call.
#
#   last_calls.links   reference, bound to links.last_call's relation
#
# The episode page shows each Last Call with its links, and a reference can't
# be queried from its target, so the Last Call reads them through this field,
# as episodes.links does for the episode. It stores nothing of its own: what a
# link points at is still set on the link.
#
# Optional, additive. Run it before deploying the code that reads it. Kept in
# step with site/seed/seed.json.
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-12-last-calls-links-view.sh https://staging.example.com
#   ../schema/2026-12-12-last-calls-links-view.sh http://localhost:4321     # dev bypass, no token
# The token needs schema:read and schema:write. Neither variable is printed.
# A rerun changes nothing.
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

const FIELD = { slug: "links", type: "reference", label: "Links" };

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
const get = async (slug) => (await call("GET", `/schema/collections/${slug}?includeFields=true`)).item;
const field = (col, slug) => col.fields.find((f) => f.slug === slug);
function print(label, col) {
	console.log(`== last_calls on ${url} (${label}) ==`);
	for (const f of col.fields) {
		const v = f.validation ?? {};
		console.log(`  ${f.slug.padEnd(14)} ${f.type.padEnd(10)} ${f.label}${f.type === "reference" ? ` → ${v.targetCollection} (relation ${v.relation}, ${v.relationSide})` : ""}`);
	}
}
/** Stop if an existing field isn't the view this script makes. */
function check(f, relation) {
	const v = f.validation ?? {};
	if (f.type !== FIELD.type || v.relation !== relation || v.relationSide !== "child" || v.targetCollection !== "links")
		fail(`last_calls.links exists as ${f.type} → ${v.targetCollection} (relation ${v.relation}, ${v.relationSide}), expected a reference bound to ${relation} as the child side`);
}

const relation = field(await get("links"), "last_call")?.validation?.relation;
if (!relation) fail("links.last_call is not a reference (schema/2026-12-12-create-links-and-last-calls.sh). Nothing changed.");
const before = await get("last_calls");
print("before", before);
const have = field(before, FIELD.slug);
if (have) {
	check(have, relation);
	console.log("== last_calls.links already exists; done: nothing to change ==");
} else {
	console.log(`== adding last_calls.links (reference, bound to relation ${relation} as the child side, optional) ==`);
	await call("POST", "/schema/collections/last_calls/fields", { ...FIELD, required: false, validation: { relation, relationSide: "child", multiple: true } });
	const after = await get("last_calls");
	if (!field(after, FIELD.slug)) fail("last_calls.links is missing after running");
	check(field(after, FIELD.slug), relation);
	print("after", after);
	console.log("== done: schema changed ==");
}
JS
