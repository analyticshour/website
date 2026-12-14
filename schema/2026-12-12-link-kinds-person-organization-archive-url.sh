#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-12 (3): kinds Person and Organization; links.archive_url.
# See docs/requirements/last-calls-and-link-types.md.
#
#   links.kind choices gain Person (profiles; Wikipedia pages about a person)
#   and Organization (company and organization home pages), before Other:
#     Book, Movie, Article, Video, Podcast, Paper/Research, Tool/Software,
#     Website, Course, Event, Person, Organization, Other
#   links.archive_url   url   an Internet Archive copy, used by the site when
#                             last_status is "dead" or "hijacked" (url stays as stored)
#
# Only adds: no stored value leaves the list, so nothing is rewritten.
#
# The emdash 1.7.1 CLI can't set a select's choices or create a URL field, so
# this script uses EmDash's schema API through the emdash package's own client
# (docs/decisions/0001-schema-changes-through-prs.md):
#   PUT  /_emdash/api/schema/collections/links/fields/kind   {validation: {options}}
#   POST /_emdash/api/schema/collections/links/fields        {slug, type: "url", label}
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-12-link-kinds-person-organization-archive-url.sh https://preview.example.com
#
# EMDASH_TOKEN needs schema:read and schema:write; read from the environment
# only, never printed. A local dev server (localhost / 127.0.0.1) needs no
# token: it uses the dev bypass. EMDASH_HEADERS (e.g. Cloudflare Access
# service-token headers, newline-separated "Name: Value") is sent with every
# request; never printed.
#
# Safe to rerun: when the choices are the new list and the field exists, it
# changes nothing. Back up the target database before running this against
# production.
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

// Keep in step with KINDS in import/lib/links.ts.
const KINDS = ["Book", "Movie", "Article", "Video", "Podcast", "Paper/Research", "Tool/Software", "Website", "Course", "Event", "Person", "Organization", "Other"];
const FIELD = { slug: "archive_url", type: "url", label: "Archive URL (used when the link is dead or hijacked)" };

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
const get = async () => (await call("GET", "/schema/collections/links?includeFields=true")).item;
const field = (col, slug) => col.fields.find((f) => f.slug === slug);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function print(label, links) {
	const a = field(links, FIELD.slug);
	console.log(`== on ${url} (${label}) ==`);
	console.log(`  links.kind choices: ${(field(links, "kind")?.validation?.options ?? []).join(", ")}`);
	console.log(`  links.${FIELD.slug}: ${a ? `${a.type}, "${a.label}"` : "(missing)"}`);
}

let links = await get();
if (!links) fail("the links collection must exist (schema/2026-12-12-create-links-and-last-calls.sh). Nothing changed.");
const kind = field(links, "kind");
if (!kind || kind.type !== "select") fail("links.kind is not a select. Nothing changed.");
const current = kind.validation?.options ?? [];
const missing = current.filter((k) => !KINDS.includes(k));
if (missing.length) fail(`links.kind has choices this script would drop: ${missing.join(", ")}. Nothing changed.`);
const have = field(links, FIELD.slug);
if (have && have.type !== FIELD.type) fail(`links.${FIELD.slug} exists as ${have.type}, expected ${FIELD.type}. Nothing changed.`);
print("before", links);

let changed = false;
if (!same(current, KINDS)) {
	console.log(`== setting links.kind choices: ${KINDS.join(", ")} ==`);
	await call("PUT", "/schema/collections/links/fields/kind", { validation: { ...kind.validation, options: KINDS } });
	changed = true;
}
if (!have) {
	console.log(`== adding links.${FIELD.slug} (${FIELD.type}, optional) ==`);
	await call("POST", "/schema/collections/links/fields", { ...FIELD, required: false });
	changed = true;
} else console.log(`== links.${FIELD.slug} already exists; skipping ==`);

links = await get();
if (!same(field(links, "kind").validation?.options ?? [], KINDS)) fail("links.kind choices are not the new list after running");
if (!field(links, FIELD.slug)) fail(`links.${FIELD.slug} is missing after running`);
print("after", links);
console.log(changed ? "== done: changed ==" : "== done: nothing to change ==");
JS
