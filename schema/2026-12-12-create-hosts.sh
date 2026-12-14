#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-12 (5): the "hosts" collection.
#
#   hosts (Hosts / Host), no public route of its own (/hosts/ lists them):
#     name          string, required
#     sort_name     string, required   last name: hosts are listed in this order
#     photo         image
#     linkedin_url  url
#     bio           text               plain text, one paragraph
#     active        boolean, default true   off = not shown on the site
#   Title column: name. Supports drafts and revisions.
#
# Kept in step with site/seed/seed.json. The emdash 1.7.1 CLI can't make a
# collection without a public route, a url field or a default value, so this
# script calls EmDash's schema API through the emdash package's own client
# (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/schema/collections               {slug, label, labelSingular, routable, supports}
#   POST /_emdash/api/schema/collections/hosts/fields  {slug, type, label, required, defaultValue}
#   PUT  /_emdash/api/schema/collections/hosts         {titleField}
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-12-create-hosts.sh https://preview.example.com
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

const HOSTS = { slug: "hosts", label: "Hosts", labelSingular: "Host", routable: false, supports: ["drafts", "revisions"] };
const TITLE_FIELD = "name";
const FIELDS = [
	{ slug: "name", type: "string", label: "Name", required: true },
	{ slug: "sort_name", type: "string", label: "Sort name (last name)", required: true },
	{ slug: "photo", type: "image", label: "Photo", required: false },
	{ slug: "linkedin_url", type: "url", label: "LinkedIn URL", required: false },
	{ slug: "bio", type: "text", label: "Bio (plain text, one paragraph)", required: false },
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
const get = () => call("GET", "/schema/collections/hosts?includeFields=true");
const find = (col, slug) => col.fields.find((f) => f.slug === slug);

function print(label, col) {
	console.log(`== hosts on ${url} (${label}) ==`);
	if (!col) return console.log("  (collection does not exist)");
	console.log(`  routable: ${col.routable}  supports: ${JSON.stringify(col.supports)}  titleField: ${JSON.stringify(col.titleField ?? null)}`);
	for (const f of col.fields) console.log(`  ${f.slug.padEnd(14)} ${f.type.padEnd(8)} ${f.required ? "required" : "optional"}  ${f.label}${f.defaultValue == null ? "" : `  (default ${JSON.stringify(f.defaultValue)})`}`);
}
/** Stop if the collection or a field that exists differs from the spec. */
function check(col, when) {
	if (col.routable !== false) fail(`hosts exists with a public route. ${when}`);
	for (const want of FIELDS) {
		const have = find(col, want.slug);
		if (!have) continue;
		for (const k of ["type", "required", "defaultValue"]) {
			const [a, b] = [have[k] ?? null, want[k] ?? null];
			if (a !== b) fail(`hosts.${want.slug} has ${k} ${JSON.stringify(a)}, expected ${JSON.stringify(b)}. ${when}`);
		}
	}
}

const before = await get();
print("before", before);
if (before) check(before, "Nothing changed.");

let changed = false;
let col = before;
if (!col) {
	console.log("== creating collection hosts (no public route) ==");
	await call("POST", "/schema/collections", HOSTS);
	changed = true;
	col = await get();
}
for (const field of FIELDS) {
	if (find(col, field.slug)) {
		console.log(`== hosts.${field.slug} already exists; skipping ==`);
		continue;
	}
	console.log(`== adding hosts.${field.slug} (${field.type}) ==`);
	await call("POST", "/schema/collections/hosts/fields", field);
	changed = true;
}
if ((col.titleField ?? null) !== TITLE_FIELD) {
	console.log(`== setting hosts titleField: ${TITLE_FIELD} ==`);
	await call("PUT", "/schema/collections/hosts", { titleField: TITLE_FIELD });
	changed = true;
}

const after = await get();
print("after", after);
if (!after) fail("hosts does not exist after running");
check(after, "Not as expected after running.");
for (const f of FIELDS) if (!find(after, f.slug)) fail(`hosts.${f.slug} is not in the schema after running`);
if (after.titleField !== TITLE_FIELD) fail("hosts titleField is not set after running");
console.log(changed ? "== done: schema changed ==" : "== done: nothing to change ==");
JS
