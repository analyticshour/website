#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-12 (4): pages.attachment, a file field.
#
#   pages.attachment   file, optional   a download that belongs to the page
#     allowedMimeTypes: .xlsx (application/vnd.openxmlformats-officedocument.
#     spreadsheetml.sheet) and .csv (text/csv)
#
# EmDash's default upload allowlist has no spreadsheets. An upload made through
# a file field is checked against that field's allowedMimeTypes instead of the
# default list. First use: the 2024 listener survey dataset on /survey/.
#
# The emdash 1.7.1 CLI can't set a field's allowedMimeTypes, so this script uses
# EmDash's schema API through the emdash package's own client
# (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/schema/collections/pages/fields
#        {slug, type: "file", label, validation: {allowedMimeTypes}}
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-12-add-page-attachment.sh https://preview.example.com
#
# EMDASH_TOKEN needs schema:read and schema:write; read from the environment
# only, never printed. A local dev server (localhost / 127.0.0.1) needs no
# token: it uses the dev bypass. EMDASH_HEADERS (e.g. Cloudflare Access
# service-token headers, newline-separated "Name: Value") is sent with every
# request; never printed.
#
# Safe to rerun: if the field exists as described, it changes nothing; if it
# exists but differs, it stops. Back up the target database before running this
# against production.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]/]+$ ]] || die "site URL must be an origin like https://example.com"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]] && is_local=1
# ${VAR:+x} tests presence without expanding the value (keeps it out of `bash -x`).
if [[ $is_local -eq 0 ]]; then
  [[ -n "${EMDASH_TOKEN:+x}" ]] || die "EMDASH_TOKEN is not set"
fi
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
[[ -f package.json && -d node_modules/emdash ]] || die "run this from the site directory"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const MIME_TYPES = ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"];
const FIELD = { slug: "attachment", type: "file", label: "Attachment (.xlsx or .csv)" };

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
const get = async () => (await call("GET", "/schema/collections/pages?includeFields=true")).item;
const find = (col) => col.fields.find((f) => f.slug === FIELD.slug);
const types = (f) => f.validation?.allowedMimeTypes ?? [];
const matches = (f) => f.type === FIELD.type && !f.required && [...types(f)].sort().join() === [...MIME_TYPES].sort().join();
function print(label, pages) {
	console.log(`== pages fields on ${url} (${label}) ==`);
	for (const f of pages.fields) console.log(`  ${f.slug}: ${f.type}${f.required ? ", required" : ""}${types(f).length ? `, allows ${types(f).join(", ")}` : ""}`);
}

let pages = await get();
print("before", pages);
const have = find(pages);
if (have) {
	if (!matches(have)) fail(`pages.${FIELD.slug} exists but differs from this script. Nothing changed.`);
	console.log("== done: nothing to change ==");
	process.exit(0);
}
console.log(`== adding pages.${FIELD.slug} (${FIELD.type}, optional) ==`);
await call("POST", "/schema/collections/pages/fields", { ...FIELD, required: false, validation: { allowedMimeTypes: MIME_TYPES } });
pages = await get();
print("after", pages);
const now = find(pages);
if (!now || !matches(now)) fail(`pages.${FIELD.slug} is not as expected after running`);
console.log("== done: changed ==");
JS
