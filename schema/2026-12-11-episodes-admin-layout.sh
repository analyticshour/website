#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-11: episodes admin layout.
#   - Field order (all nine fields, every time), as Tim set it on staging:
#       episode_number, title, audio_url, show_notes, featured_image,
#       photo_credit, transcript_source, legacy_path, transcript
#   - Admin list columns: listColumns ["episode_number"].
#   - Admin list Date column: dateField "publishedAt" (the default is the
#     last-updated time, which for imported episodes is the import).
# All three are kept in step with the episodes collection in
# site/seed/seed.json.
#
# The emdash 1.7.1 CLI can't do either, so this script calls EmDash's schema
# API through the emdash package's own client (see the API note in
# docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/schema/collections/episodes/fields/reorder {fieldSlugs}
#   PUT  /_emdash/api/schema/collections/episodes {admin, dateField}
# The reorder endpoint sets each listed field's position and silently ignores
# unknown slugs, so the script always sends all nine and first checks that
# the collection has exactly those fields. A collection update replaces the
# whole admin object, so listColumns is merged into the existing one.
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-11-episodes-admin-layout.sh https://preview.example.com
#
# The token needs the schema:read and schema:write scopes. It is read from the
# EMDASH_TOKEN environment variable only, never from an argument. A local dev
# server (localhost / 127.0.0.1) needs no token: it uses the dev bypass.
# EMDASH_HEADERS (e.g. Cloudflare Access service-token headers, newline-
# separated "Name: Value") is sent with every request; never printed.
#
# Safe to rerun: if the order and list columns already match, it changes
# nothing. Back up the target database before running this against production.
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
export LAYOUT_URL="$URL" LAYOUT_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const COLLECTION = "episodes";
const ORDER = [
	"episode_number",
	"title",
	"audio_url",
	"show_notes",
	"featured_image",
	"photo_credit",
	"transcript_source",
	"legacy_path",
	"transcript",
];
const LIST_COLUMNS = ["episode_number"];
const DATE_FIELD = "publishedAt";

const url = process.env.LAYOUT_URL;
const client = new EmDashClient({
	baseUrl: url,
	...(process.env.LAYOUT_LOCAL === "1" ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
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
	const fields = [...(col.fields ?? [])].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
	return { col, fields, order: fields.map((f) => f.slug), listColumns: col.admin?.listColumns ?? [], dateField: col.dateField ?? null };
}

function print(label, s) {
	console.log(`== ${COLLECTION} on ${url} (${label}) ==`);
	for (const f of s.fields) {
		console.log(`  ${String(f.sortOrder).padStart(2)}  ${f.slug.padEnd(18)} ${f.type.padEnd(13)} ${f.required ? "required" : "optional"}  ${f.label}`);
	}
	console.log(`  admin: ${JSON.stringify(s.col.admin ?? null)}  dateField: ${JSON.stringify(s.dateField)}`);
}

async function send(method, path, body) {
	const res = await client.requestRaw(method, path, body);
	if (!res.ok) {
		const err = await res.json().catch(() => ({}));
		fail(`${method} ${path}: HTTP ${res.status} ${err?.error?.code ?? ""} ${err?.error?.message ?? ""}`);
	}
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

const before = await get();
print("before", before);

const have = new Set(before.order);
const missing = ORDER.filter((s) => !have.has(s));
const extra = before.order.filter((s) => !ORDER.includes(s));
if (missing.length || extra.length) {
	fail(`expected exactly the nine episodes fields; missing: ${missing.join(", ") || "none"}; unexpected: ${extra.join(", ") || "none"}. Nothing changed.`);
}

const orderOk = same(before.order, ORDER);
const columnsOk = same(before.listColumns, LIST_COLUMNS);
const dateOk = before.dateField === DATE_FIELD;
if (orderOk && columnsOk && dateOk) {
	console.log("== field order, list columns and date field already match; skipping ==");
	console.log("== done: nothing to change ==");
	process.exit(0);
}

if (!orderOk) {
	console.log(`== reordering fields: ${ORDER.join(", ")} ==`);
	await send("POST", `/schema/collections/${COLLECTION}/fields/reorder`, { fieldSlugs: ORDER });
}
if (!columnsOk) {
	const admin = { ...(before.col.admin ?? {}), listColumns: LIST_COLUMNS };
	console.log(`== setting admin: ${JSON.stringify(admin)} ==`);
	await send("PUT", `/schema/collections/${COLLECTION}`, { admin });
}
if (!dateOk) {
	console.log(`== setting dateField: ${DATE_FIELD} ==`);
	await send("PUT", `/schema/collections/${COLLECTION}`, { dateField: DATE_FIELD });
}

const after = await get();
if (!same(after.order, ORDER)) fail(`reorder succeeded but the order is ${after.order.join(", ")}`);
if (!same(after.listColumns, LIST_COLUMNS)) fail(`update succeeded but listColumns is ${JSON.stringify(after.listColumns)}`);
if (after.dateField !== DATE_FIELD) fail(`update succeeded but dateField is ${JSON.stringify(after.dateField)}`);
print("after", after);
console.log("== done: schema changed ==");
JS
