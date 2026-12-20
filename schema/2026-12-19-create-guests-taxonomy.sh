#!/usr/bin/env bash
# deploy-production: site-content
# Schema change 2026-12-19: the "guests" taxonomy on episodes (#50).
#
#   guests (Guests / Guest): flat, on the episodes collection; an episode can
#   have several. No terms here: import/guests.ts creates them from the
#   WordPress guests already imported, and new ones are added in the admin
#   (or by the publish script, #11). /episodes/?guest=<slug> lists a guest's episodes.
#
# Kept in step with site/seed/seed.json. The emdash 1.7.1 CLI can't create a
# taxonomy, so this script calls EmDash's API through the emdash package's own
# client (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/taxonomies   {name, label, labelSingular, hierarchical, collections}
#
# Additive: run it before deploying the code that reads it (the code also
# works without it: no guest filter, no guests on episode pages).
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-19-create-guests-taxonomy.sh https://staging.example.com
#   ../schema/2026-12-19-create-guests-taxonomy.sh http://localhost:4321     # dev bypass, no token
#
# The token needs content:read and taxonomies:manage (content:write includes
# it), as for the topics script; the schema scopes don't cover taxonomies. It
# is read from EMDASH_TOKEN only, never from an argument. EMDASH_HEADERS
# (newline-separated "Name: Value") is sent with every request. Neither is
# printed.
#
# Safe to rerun: the taxonomy is created only if missing. An existing one
# that differs stops the script before anything changes. Back up the target
# database before running this against production.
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

const DEF = { name: "guests", label: "Guests", labelSingular: "Guest", hierarchical: false, collections: ["episodes"] };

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
const get = async () => (await call("GET", `/taxonomies/${DEF.name}`))?.taxonomy ?? null;

function print(label, def) {
	console.log(`== ${DEF.name} on ${url} (${label}) ==`);
	if (!def) return console.log("  (taxonomy does not exist)");
	console.log(`  ${def.label} / ${def.labelSingular}  hierarchical: ${def.hierarchical}  collections: ${JSON.stringify(def.collections)}`);
}
/** Stop if the taxonomy exists and differs from the spec. */
function check(def, when) {
	for (const k of Object.keys(DEF)) {
		if (JSON.stringify(def[k]) !== JSON.stringify(DEF[k])) fail(`${DEF.name} has ${k} ${JSON.stringify(def[k])}, expected ${JSON.stringify(DEF[k])}. ${when}`);
	}
}

const before = await get();
print("before", before);
if (before) {
	check(before, "Nothing changed.");
	console.log("== done: nothing to change ==");
	process.exit(0);
}
console.log(`== creating taxonomy ${DEF.name} on ${DEF.collections.join(", ")} ==`);
await call("POST", "/taxonomies", DEF);
const after = await get();
print("after", after);
if (!after) fail(`${DEF.name} does not exist after running`);
check(after, "Not as expected after running.");
console.log("== done: schema changed ==");
JS
