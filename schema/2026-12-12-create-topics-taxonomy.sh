#!/usr/bin/env bash
# deploy-production: site-content
# Schema change 2026-12-12 (6): the "topics" taxonomy on episodes.
#
#   topics (Topics / Topic): flat, on the episodes collection; an episode can
#   have several. Its terms (slug, name, description) are the "topics" list in
#   import/data/topics.json, created in that order. Topics replace the
#   WordPress tags; import/transform.ts assigns them to episodes.
#
# Kept in step with site/seed/seed.json. The emdash 1.7.1 CLI can't create a
# taxonomy, so this script calls EmDash's API through the emdash package's own
# client (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/taxonomies               {name, label, labelSingular, hierarchical, collections}
#   POST /_emdash/api/taxonomies/topics/terms  {slug, label, description}
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-12-create-topics-taxonomy.sh https://preview.example.com
#
# The token needs content:read and taxonomies:manage (content:write includes
# it); the schema scopes the other scripts use don't cover taxonomies. It is
# read from the EMDASH_TOKEN environment variable only, never from an
# argument. A local dev server (localhost / 127.0.0.1) needs no token: it uses
# the dev bypass. EMDASH_HEADERS (e.g. Cloudflare Access service-token headers,
# newline-separated "Name: Value") is sent with every request; never printed.
#
# Safe to rerun: the taxonomy and terms are created only if missing. An
# existing one that differs stops the script before anything changes. Terms
# that aren't in the file are listed and left alone. Back up the target
# database before running this against production.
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
TOPICS_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/import/data/topics.json"
[[ -f "$TOPICS_FILE" ]] || die "$TOPICS_FILE is missing"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local" TOPICS_FILE

node --input-type=module - <<'JS'
import { readFileSync } from "node:fs";
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const DEF = { name: "topics", label: "Topics", labelSingular: "Topic", hierarchical: false, collections: ["episodes"] };
const TERMS = JSON.parse(readFileSync(process.env.TOPICS_FILE, "utf8")).topics.map((t) => ({ slug: t.slug, label: t.name, description: t.description }));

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
	return json.data;
}
async function get() {
	const def = (await call("GET", `/taxonomies/${DEF.name}`))?.taxonomy;
	if (!def) return null;
	const { terms } = await call("GET", `/taxonomies/${DEF.name}/terms?includeCounts=false`);
	return { def, terms };
}

function print(label, t) {
	console.log(`== ${DEF.name} on ${url} (${label}) ==`);
	if (!t) return console.log("  (taxonomy does not exist)");
	console.log(`  ${t.def.label} / ${t.def.labelSingular}  hierarchical: ${t.def.hierarchical}  collections: ${JSON.stringify(t.def.collections)}`);
	for (const x of t.terms) console.log(`  ${x.slug.padEnd(32)} ${x.label}: ${x.description ?? ""}`);
}
/** Stop if the taxonomy or a term that exists differs from the spec. */
function check(t, when) {
	for (const k of Object.keys(DEF)) {
		if (JSON.stringify(t.def[k]) !== JSON.stringify(DEF[k])) fail(`${DEF.name} has ${k} ${JSON.stringify(t.def[k])}, expected ${JSON.stringify(DEF[k])}. ${when}`);
	}
	for (const want of TERMS) {
		const have = t.terms.find((x) => x.slug === want.slug);
		if (!have) continue;
		for (const k of ["label", "description"]) {
			if (have[k] !== want[k]) fail(`topic ${want.slug} has ${k} ${JSON.stringify(have[k])}, expected ${JSON.stringify(want[k])}. ${when}`);
		}
	}
}

const before = await get();
print("before", before);
if (before) check(before, "Nothing changed.");

let changed = false;
if (!before) {
	console.log(`== creating taxonomy ${DEF.name} on ${DEF.collections.join(", ")} ==`);
	await call("POST", "/taxonomies", DEF);
	changed = true;
}
for (const term of TERMS) {
	if (before?.terms.some((x) => x.slug === term.slug)) {
		console.log(`== topic ${term.slug} already exists; skipping ==`);
		continue;
	}
	console.log(`== adding topic ${term.slug} ==`);
	await call("POST", `/taxonomies/${DEF.name}/terms`, term);
	changed = true;
}

const after = await get();
print("after", after);
if (!after) fail(`${DEF.name} does not exist after running`);
check(after, "Not as expected after running.");
for (const t of TERMS) if (!after.terms.some((x) => x.slug === t.slug)) fail(`topic ${t.slug} is missing after running`);
const extra = after.terms.filter((x) => !TERMS.some((t) => t.slug === x.slug));
if (extra.length) console.log(`== not in topics.json, left alone: ${extra.map((x) => x.slug).join(", ")} ==`);
console.log(changed ? "== done: schema changed ==" : "== done: nothing to change ==");
JS
