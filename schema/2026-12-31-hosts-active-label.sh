#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-31: what unticking a host's "Active" does now (#93).
#
#   hosts.active: label "Active (shown on the site)" becomes
#   "Active (untick for a former host: moves to Host Emeritus)"
#
# Only the label in the admin; no stored value changes. A host with it unticked
# used to be hidden; the About page now lists them under Host Emeritus.
# To hide a host, unpublish the entry.
#
# Not in the emdash 1.7.1 CLI, so this uses EmDash's schema API through the
# emdash package's own client (docs/decisions/0001-schema-changes-through-prs.md):
#   PUT /_emdash/api/schema/collections/hosts/fields/active  {label}
# Kept in step with site/seed/seed.json.
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-31-hosts-active-label.sh https://staging.example.com
#   ../schema/2026-12-31-hosts-active-label.sh http://localhost:4321     # dev bypass, no token
# The token needs schema:read and schema:write. Neither variable is printed.
# Safe to rerun.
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

const OLD = "Active (shown on the site)";
const NEW = "Active (untick for a former host: moves to Host Emeritus)";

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
const PATH = "/schema/collections/hosts";
const get = async () => (await call("GET", `${PATH}?includeFields=true`)).item.fields.find((f) => f.slug === "active");

const before = await get();
console.log(`== hosts.active on ${url} (before) ==\n  ${before ? `${before.type}, "${before.label}"` : "(missing)"}`);
if (before?.type !== "boolean") fail(`hosts.active is ${before?.type ?? "missing"}, expected boolean. Nothing changed.`);
if (before.label === NEW) {
	console.log("== done: nothing to change ==");
	process.exit(0);
}
if (before.label !== OLD) fail(`hosts.active has another label than expected ("${OLD}"). Nothing changed.`);
await call("PUT", `${PATH}/fields/active`, { label: NEW });
const after = await get();
console.log(`== hosts.active on ${url} (after) ==\n  ${after.type}, "${after.label}"`);
if (after.label !== NEW || after.type !== before.type || JSON.stringify(after.defaultValue) !== JSON.stringify(before.defaultValue)) fail("the field isn't as expected after running");
console.log("== done: schema changed ==");
JS
