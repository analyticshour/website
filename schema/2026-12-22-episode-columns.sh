#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-22: show the episode in the Links and Last Calls lists
# (#111; Tim, Dec 21).
#
#   links, last_calls   episode_label  string, searchable   "#313: Title"
#                       episode_date   datetime             the list's Date column (dateField)
#   last_calls          link_titles    string, searchable   "Title; Title"
#   list columns        links: episode_label; last_calls: episode_label, link_titles
#
# The fields are copies, for the admin lists only: the public site doesn't read
# them. publish/refresh-episode-columns.ts fills them in and keeps them right,
# and publish/episode.ts does for the records it writes (decision 0002). Until
# the first fill, the lists show each record's updated date.
#
# The text fields are "string", not "text": EmDash shows no "text" field as a
# list column. "Searchable" makes the list's search box look in them. It doesn't
# turn site search on for these collections ("Search" stays unticked, and there
# is no index), so the public search doesn't change.
#
# Not settable through the emdash 1.7.1 CLI, so this uses EmDash's schema API
# through the emdash package's own client (docs/decisions/0001):
#   POST /_emdash/api/schema/collections/{slug}/fields
#   PUT  /_emdash/api/schema/collections/{slug}   {admin, dateField}
#
# Optional, additive. Run it before publish/episode.ts or the refresh script is
# next used. Kept in step with site/seed/seed.json.
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-22-episode-columns.sh https://staging.example.com
#   ../schema/2026-12-22-episode-columns.sh http://localhost:4321     # dev bypass, no token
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

const LABEL = { slug: "episode_label", type: "string", label: "Episode (auto-filled)", searchable: true };
const DATE = { slug: "episode_date", type: "datetime", label: "Episode date (auto-filled)" };
const TITLES = { slug: "link_titles", type: "string", label: "Link titles (auto-filled)", searchable: true };
const WANT = {
	links: { fields: [LABEL, DATE], columns: ["episode_label"] },
	last_calls: { fields: [LABEL, DATE, TITLES], columns: ["episode_label", "link_titles"] },
};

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
const columns = (col) => col.admin?.listColumns ?? [];
function print(when, col) {
	console.log(`== ${col.slug} on ${url} (${when}) ==`);
	for (const f of col.fields) console.log(`  ${f.slug.padEnd(14)} ${f.type.padEnd(10)} ${f.label}${f.searchable ? " [searchable]" : ""}`);
	console.log(`  list columns: ${columns(col).join(", ") || "(none)"}; Date column: ${col.dateField ?? "(default)"}; features: ${(col.supports ?? []).join(", ")}`);
}
const differs = (f, want) => f.type !== want.type || f.label !== want.label || Boolean(f.searchable) !== Boolean(want.searchable) || Boolean(f.required);

// Look at both collections before changing either.
const before = {};
for (const [slug, want] of Object.entries(WANT)) {
	const col = (before[slug] = await get(slug));
	print("before", col);
	for (const w of want.fields) {
		const f = field(col, w.slug);
		if (f && differs(f, w)) fail(`${slug}.${w.slug} exists as ${f.type} "${f.label}"${f.searchable ? ", searchable" : ""}, expected ${w.type} "${w.label}"${w.searchable ? ", searchable" : ""}. Nothing changed.`);
	}
	const other = columns(col).filter((c) => !want.columns.includes(c));
	if (other.length) fail(`${slug} already shows other list columns (${other.join(", ")}). Nothing changed.`);
	if (col.dateField && col.dateField !== DATE.slug) fail(`${slug}'s Date column is already ${col.dateField}. Nothing changed.`);
}

let changed = false;
for (const [slug, want] of Object.entries(WANT)) {
	const col = before[slug];
	for (const w of want.fields) {
		if (field(col, w.slug)) continue;
		console.log(`== adding ${slug}.${w.slug} (${w.type}, optional${w.searchable ? ", searchable" : ""}) ==`);
		await call("POST", `/schema/collections/${slug}/fields`, { ...w, required: false });
		changed = true;
	}
	if (col.dateField !== DATE.slug || columns(col).join() !== want.columns.join()) {
		console.log(`== ${slug}: list columns ${want.columns.join(", ")}; Date column ${DATE.slug} ==`);
		// "admin" is replaced whole, so the current one goes along.
		await call("PUT", `/schema/collections/${slug}`, { admin: { ...col.admin, listColumns: want.columns }, dateField: DATE.slug });
		changed = true;
	}
}
if (!changed) {
	console.log("== both collections have all of this already; done: nothing to change ==");
} else {
	for (const [slug, want] of Object.entries(WANT)) {
		const after = await get(slug);
		print("after", after);
		if (want.fields.some((w) => !field(after, w.slug) || differs(field(after, w.slug), w)) || columns(after).join() !== want.columns.join() || after.dateField !== DATE.slug) fail(`${slug} isn't as expected after running`);
		if ((after.supports ?? []).join() !== (before[slug].supports ?? []).join() || after.hasSeo !== before[slug].hasSeo) fail(`${slug}'s features changed: ${(after.supports ?? []).join(", ")}`);
	}
	console.log("== done: schema changed ==");
}
JS
