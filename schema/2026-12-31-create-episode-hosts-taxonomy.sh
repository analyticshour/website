#!/usr/bin/env bash
# deploy-production: site-content
# Schema change 2026-12-31: the "episode_hosts" taxonomy on episodes (#93).
#
#   episode_hosts (Episode hosts / Episode host): flat, on the episodes
#   collection; an episode has one or more. Its terms are the show's hosts,
#   former ones included, with the slugs of the `hosts` collection (which holds
#   their bios and photos; a taxonomy, because EmDash can't filter episodes by a
#   reference). import/episode-hosts.ts gives the past episodes theirs.
#   /episodes/?host=<slug> lists a host's episodes.
#
# Kept in step with site/seed/seed.json. The emdash 1.7.1 CLI can't create a
# taxonomy, so this script calls EmDash's API through the emdash package's own
# client (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/taxonomies                      {name, label, labelSingular, hierarchical, collections}
#   POST /_emdash/api/taxonomies/episode_hosts/terms  {slug, label}
#
# Additive: run it before deploying the code that reads it (the code also
# works without it: no host filter).
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-31-create-episode-hosts-taxonomy.sh https://staging.example.com
#   ../schema/2026-12-31-create-episode-hosts-taxonomy.sh http://localhost:4321     # dev bypass, no token
#
# The token needs content:read and taxonomies:manage (content:write includes
# it), as for the topics script; the schema scopes don't cover taxonomies. It
# is read from EMDASH_TOKEN only, never from an argument. EMDASH_HEADERS
# (newline-separated "Name: Value") is sent with every request. Neither is
# printed.
#
# Safe to rerun: what exists is skipped. A taxonomy that differs stops the
# script before anything changes; a term renamed in the admin is left alone.
# Back up the target database before running this against production.
set -euo pipefail

die() { echo "error: $*" >&2; exit 1; }

[[ $# -eq 1 ]] || die "usage: $0 <site-url>"
URL="${1%/}"
[[ "$URL" =~ ^https?://[^[:space:]/]+$ ]] || die "site URL must be an origin like https://example.com"
is_local=0
[[ "$URL" =~ ^https?://(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$ ]] && is_local=1
# ${VAR:+x} tests presence without expanding the value (keeps it out of `bash -x`).
[[ $is_local -eq 1 || -n "${EMDASH_TOKEN:+x}" ]] || die "EMDASH_TOKEN is not set"
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
[[ -f package.json && -d node_modules/emdash ]] || die "run this from the site directory"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

const DEF = { name: "episode_hosts", label: "Episode hosts", labelSingular: "Episode host", hierarchical: false, collections: ["episodes"] };
const TERMS = [
	{ slug: "jim-cain", label: "Jim Cain" },
	{ slug: "michael-helbling", label: "Michael Helbling" },
	{ slug: "julie-hoyer", label: "Julie Hoyer" },
	{ slug: "moe-kiss", label: "Moe Kiss" },
	{ slug: "val-kroll", label: "Val Kroll" },
	{ slug: "tim-wilson", label: "Tim Wilson" },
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
	return json.data;
}
async function get() {
	const def = (await call("GET", `/taxonomies/${DEF.name}`))?.taxonomy;
	if (!def) return null;
	return { def, terms: (await call("GET", `/taxonomies/${DEF.name}/terms?includeCounts=false`)).terms };
}

function print(label, t) {
	console.log(`== ${DEF.name} on ${url} (${label}) ==`);
	if (!t) return console.log("  (taxonomy does not exist)");
	console.log(`  ${t.def.label} / ${t.def.labelSingular}  hierarchical: ${t.def.hierarchical}  collections: ${JSON.stringify(t.def.collections)}`);
	for (const x of t.terms) console.log(`  ${x.slug.padEnd(18)} ${x.label}`);
}
/** Stop if the taxonomy exists and differs from the spec. */
function check(t, when) {
	for (const k of Object.keys(DEF)) {
		if (JSON.stringify(t.def[k]) !== JSON.stringify(DEF[k])) fail(`${DEF.name} has ${k} ${JSON.stringify(t.def[k])}, expected ${JSON.stringify(DEF[k])}. ${when}`);
	}
}

const before = await get();
print("before", before);
if (before) check(before, "Nothing changed.");
const missing = TERMS.filter((t) => !before?.terms.some((x) => x.slug === t.slug));
if (before && !missing.length) {
	console.log("== done: nothing to change ==");
	process.exit(0);
}
if (!before) {
	console.log(`== creating taxonomy ${DEF.name} on ${DEF.collections.join(", ")} ==`);
	await call("POST", "/taxonomies", DEF);
}
for (const term of missing) {
	console.log(`== adding ${term.slug} ==`);
	await call("POST", `/taxonomies/${DEF.name}/terms`, term);
}
const after = await get();
print("after", after);
if (!after) fail(`${DEF.name} does not exist after running`);
check(after, "Not as expected after running.");
for (const t of TERMS) if (!after.terms.some((x) => x.slug === t.slug)) fail(`${t.slug} is missing after running`);
console.log("== done: schema changed ==");
JS
