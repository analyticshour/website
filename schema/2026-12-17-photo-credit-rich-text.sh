#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-17: episodes.photo_credit becomes rich text, so a
# credit keeps its links ("Photo by <a>luthfi alfarizi</a> on <a>Unsplash</a>").
#
#   episodes.photo_credit: string -> portableText (same slug, same label,
#   same place in the admin: right after featured_image)
#
# EmDash can't change a field's type when the column type changes ("requires
# a manual content migration"), so the script removes the field and adds it
# again. Removing it drops the column and every credit it holds:
#   - imported episodes get theirs back from the next import/transform.ts run
#     (on production: the cutover import, which runs after the schema scripts);
#   - a credit typed in the admin is lost. Until cutover, no episode is edited
#     on production (docs/decisions/README.md), so there are none there.
# Take a restore point first (docs/decisions/0001).
#
# Field order needs EmDash's schema API, which the emdash 1.7.1 CLI doesn't
# offer, so this calls it through the emdash package's own client
# (docs/decisions/0001):
#   GET    /_emdash/api/schema/collections/episodes?includeFields=true
#   DELETE /_emdash/api/schema/collections/episodes/fields/photo_credit
#   POST   /_emdash/api/schema/collections/episodes/fields          {slug, label, type}
#   POST   /_emdash/api/schema/collections/episodes/fields/reorder  {fieldSlugs: every field}
#
# Kept in step with site/seed/seed.json and site/emdash-env.d.ts.
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-17-photo-credit-rich-text.sh https://staging.example.com
#   ../schema/2026-12-17-photo-credit-rich-text.sh http://localhost:4321     # dev bypass, no token
# The token needs schema:read and schema:write. Neither variable is printed.
# A rerun changes nothing: once photo_credit is portableText it is left alone
# (only put back after featured_image if it has moved).
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]/]+$ ]] || die "site URL must be an origin like https://example.com"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]] && is_local=1
# ${VAR:+x} tests presence without expanding the token (keeps it out of `bash -x`).
[[ $is_local -eq 1 || -n "${EMDASH_TOKEN:+x}" ]] || die "EMDASH_TOKEN is not set"
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
[[ -f package.json && -d node_modules/emdash ]] || die "run this from the site directory"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const COLLECTION = "episodes";
const FIELD = { slug: "photo_credit", label: "Photo credit", type: "portableText" };
const OLD_TYPE = "string";
const AFTER = "featured_image";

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

async function get() {
	const res = await client.requestRaw("GET", `/schema/collections/${COLLECTION}?includeFields=true`);
	const type = res.headers.get("content-type") ?? "";
	if (!type.includes("json")) fail(`${url} answered HTTP ${res.status} with ${type || "no content type"}, not the EmDash API`);
	const body = await res.json();
	if (!res.ok) fail(`GET ${COLLECTION} schema: HTTP ${res.status} ${body?.error?.code ?? ""} ${body?.error?.message ?? ""}`);
	const col = body?.data?.item ?? body?.item;
	if (!col) fail(`no ${COLLECTION} collection on ${url}`);
	const fields = [...(col.fields ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
	return { fields, order: fields.map((f) => f.slug), field: fields.find((f) => f.slug === FIELD.slug) };
}

function print(label, s) {
	console.log(`== ${COLLECTION} on ${url} (${label}) ==`);
	for (const f of s.fields) {
		console.log(`  ${String(f.sortOrder).padStart(2)}  ${f.slug.padEnd(18)} ${f.type.padEnd(13)} ${f.required ? "required" : "optional"}  ${f.label}`);
	}
}

async function send(method, path, body) {
	const res = await client.requestRaw(method, path, body);
	if (!res.ok) {
		const err = await res.json().catch(() => ({}));
		fail(`${method} ${path}: HTTP ${res.status} ${err?.error?.code ?? ""} ${err?.error?.message ?? ""}`);
	}
}

/** Every field, with photo_credit right after featured_image. */
function wantedOrder(order) {
	const rest = order.filter((s) => s !== FIELD.slug);
	const at = rest.indexOf(AFTER);
	if (at === -1) fail(`${COLLECTION} has no ${AFTER} field. Nothing more changed.`);
	return [...rest.slice(0, at + 1), FIELD.slug, ...rest.slice(at + 1)];
}
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const before = await get();
print("before", before);
const f = before.field;
if (f && f.type !== OLD_TYPE && f.type !== FIELD.type) {
	fail(`${COLLECTION}.${FIELD.slug} is ${f.type}, expected ${OLD_TYPE} or ${FIELD.type}. Nothing changed.`);
}
// EmDash rebuilds the search state when a searchable field is removed; this
// one is not searchable, so search is left alone (docs/decisions/0003).
if (f?.searchable) fail(`${COLLECTION}.${FIELD.slug} is searchable, expected not. Nothing changed.`);
if (f && f.type === FIELD.type && f.required) fail(`${COLLECTION}.${FIELD.slug} is required, expected optional. Nothing changed.`);
// Check the order can be set before removing anything.
wantedOrder(before.order);

let changed = false;
if (f?.type === OLD_TYPE) {
	console.log(`== removing ${COLLECTION}.${FIELD.slug} (${OLD_TYPE}; drops its column and the credits in it) ==`);
	await send("DELETE", `/schema/collections/${COLLECTION}/fields/${FIELD.slug}`);
	changed = true;
}
if (f?.type !== FIELD.type) {
	console.log(`== adding ${COLLECTION}.${FIELD.slug} (${FIELD.type}) ==`);
	await send("POST", `/schema/collections/${COLLECTION}/fields`, FIELD);
	changed = true;
}

const mid = await get();
const order = wantedOrder(mid.order);
if (!same(mid.order, order)) {
	console.log(`== reordering fields: ${order.join(", ")} ==`);
	await send("POST", `/schema/collections/${COLLECTION}/fields/reorder`, { fieldSlugs: order });
	changed = true;
}

const after = await get();
if (after.field?.type !== FIELD.type) fail(`${COLLECTION}.${FIELD.slug} is ${after.field?.type ?? "missing"} after running`);
if (!same(after.order, order)) fail(`reorder succeeded but the order is ${after.order.join(", ")}`);
print("after", after);
console.log(changed ? "== done: schema changed ==" : "== done: nothing to change ==");
JS
