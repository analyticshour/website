#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-16: the "sponsors" and "sponsor_links" collections (#13).
#
#   sponsors (Sponsors / Sponsor), no public route:
#     name          string, required
#     logo          image              one per sponsor, past episodes included
#     dark_box      boolean            navy box behind a logo too light for the usual one
#     default_url   url, required
#     start_date    datetime, required emdash has no date-only type: the site
#     end_date      datetime           reads the day and ignores the time.
#                                      No end date = current sponsor
#     placement     select: pre-roll, mid-roll, post-roll
#     format        select: host-read, produced, segment sponsorship
#     segment_name  string             e.g. "Conductrics Quiz"
#   sponsor_links (Sponsor links / Sponsor link), no public route:
#     episode       reference → episodes
#     sponsor       reference → sponsors
#     url           url, required
#   episodes.sponsor_links, the other end of sponsor_links.episode (a read-only
#   view for the episode page: a reference can't be queried from its target).
#
# An episode's sponsors are those whose dates cover its publish date; a sponsor
# link only overrides where the logo points in one episode (docs/production.md,
# "Sponsors").
#
# Kept in step with site/seed/seed.json. The emdash 1.7.1 CLI can't make a
# collection without a public route, a reference or url field, or a select's
# choices, so this script calls EmDash's schema API through the emdash
# package's own client (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/schema/collections                 {slug, label, labelSingular, routable, supports}
#   POST /_emdash/api/schema/collections/{slug}/fields   {slug, type, label, required, validation}
#   PUT  /_emdash/api/schema/collections/{slug}          {titleField}
#
# Additive: run it before deploying the code that reads these collections.
#
# Usage, from the site/ directory (needs its node_modules):
#   EMDASH_TOKEN=... EMDASH_HEADERS=... ../schema/2026-12-16-create-sponsors.sh https://staging.example.com
#   ../schema/2026-12-16-create-sponsors.sh http://localhost:4321     # dev bypass, no token
# The token needs schema:read and schema:write. Neither variable is printed.
# A rerun changes nothing. An existing field that differs stops the script
# before anything changes.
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

// Collections in creation order (sponsors first: sponsor_links.sponsor points at it).
const COLLECTIONS = [
	{
		slug: "sponsors",
		label: "Sponsors",
		labelSingular: "Sponsor",
		supports: ["drafts", "revisions"],
		titleField: "name",
		fields: [
			{ slug: "name", type: "string", label: "Name", required: true },
			{ slug: "logo", type: "image", label: "Logo (shown on every episode, past ones too)" },
			{ slug: "dark_box", type: "boolean", label: "Dark box behind the logo (for a light-coloured logo)" },
			{ slug: "default_url", type: "url", label: "Default link", required: true },
			{ slug: "start_date", type: "datetime", label: "First day (the time is ignored)", required: true },
			{ slug: "end_date", type: "datetime", label: "Last day (empty = current sponsor)" },
			{ slug: "placement", type: "select", label: "Placement", options: ["pre-roll", "mid-roll", "post-roll"] },
			{ slug: "format", type: "select", label: "Format", options: ["host-read", "produced", "segment sponsorship"] },
			{ slug: "segment_name", type: "string", label: "Segment name (e.g. Conductrics Quiz, Last Call)" },
		],
	},
	{
		slug: "sponsor_links",
		label: "Sponsor links",
		labelSingular: "Sponsor link",
		supports: ["revisions"],
		// No title column: EmDash takes no url or reference field for it, so the list shows the slug.
		titleField: null,
		fields: [
			{ slug: "episode", type: "reference", label: "Episode", target: "episodes" },
			{ slug: "sponsor", type: "reference", label: "Sponsor", target: "sponsors" },
			{ slug: "url", type: "url", label: "Link for this episode", required: true },
		],
	},
];
// The field on episodes that views the other end of sponsor_links.episode.
const BOUND = { collection: "episodes", slug: "sponsor_links", type: "reference", label: "Sponsor links", bindTo: ["sponsor_links", "episode"] };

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
const get = (slug) => call("GET", `/schema/collections/${slug}?includeFields=true`);
const find = (col, slug) => col?.fields.find((f) => f.slug === slug);

function print(label, col, slug) {
	console.log(`== ${slug} on ${url} (${label}) ==`);
	if (!col) return console.log("  (collection does not exist)");
	console.log(`  routable: ${col.routable}  supports: ${JSON.stringify(col.supports)}  titleField: ${JSON.stringify(col.titleField ?? null)}`);
	for (const f of [...col.fields].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
		const v = f.validation ?? {};
		const extra = f.type === "reference" ? ` → ${v.targetCollection} (relation ${v.relation}, ${v.relationSide})` : f.type === "select" ? ` [${(v.options ?? []).join(", ")}]` : "";
		console.log(`  ${f.slug.padEnd(17)} ${f.type.padEnd(13)} ${f.required ? "required" : "optional"}  ${f.label}${extra}`);
	}
}

/** Stop if an existing field differs from the spec. */
function check(collection, have, want, when, relation) {
	const v = have.validation ?? {};
	const where = `${collection}.${want.slug}`;
	if (have.type !== want.type) fail(`${where} exists as ${have.type}, expected ${want.type}. ${when}`);
	if (Boolean(have.required) !== Boolean(want.required)) fail(`${where} is ${have.required ? "required" : "optional"}, expected ${want.required ? "required" : "optional"}. ${when}`);
	if (want.target && v.targetCollection !== want.target) fail(`${where} points at ${v.targetCollection}, expected ${want.target}. ${when}`);
	if (want.options && JSON.stringify(v.options) !== JSON.stringify(want.options)) fail(`${where} has choices ${JSON.stringify(v.options)}, expected ${JSON.stringify(want.options)}. ${when}`);
	if (relation && (v.relation !== relation || v.relationSide !== "child")) fail(`${where} is bound to ${v.relation} (${v.relationSide}), expected ${relation} (child). ${when}`);
}
function checkAll(state, when) {
	for (const c of COLLECTIONS) {
		const col = state[c.slug];
		if (!col) continue;
		if (col.routable !== false) fail(`${c.slug} exists with a public route. ${when}`);
		for (const want of c.fields) {
			const have = find(col, want.slug);
			if (have) check(c.slug, have, want, when);
		}
	}
	const have = find(state.episodes, BOUND.slug);
	if (have) check(BOUND.collection, have, { ...BOUND, target: BOUND.bindTo[0] }, when, find(state[BOUND.bindTo[0]], BOUND.bindTo[1])?.validation?.relation);
}
async function readAll() {
	const state = {};
	for (const slug of [...COLLECTIONS.map((c) => c.slug), "episodes"]) state[slug] = await get(slug);
	return state;
}

const before = await readAll();
for (const slug of Object.keys(before)) print("before", before[slug], slug);
if (!before.episodes) fail("the episodes collection does not exist. Nothing changed.");
checkAll(before, "Nothing changed.");

let changed = false;
for (const c of COLLECTIONS) {
	let col = before[c.slug];
	if (!col) {
		console.log(`== creating collection ${c.slug} (no public route) ==`);
		await call("POST", "/schema/collections", { slug: c.slug, label: c.label, labelSingular: c.labelSingular, routable: false, supports: c.supports });
		changed = true;
		col = await get(c.slug);
	}
	for (const want of c.fields) {
		if (find(col, want.slug)) {
			console.log(`== ${c.slug}.${want.slug} already exists; skipping ==`);
			continue;
		}
		const validation = want.target ? { targetCollection: want.target } : want.options ? { options: want.options } : undefined;
		console.log(`== adding ${c.slug}.${want.slug} (${want.type}${want.target ? ` → ${want.target}` : ""}) ==`);
		await call("POST", `/schema/collections/${c.slug}/fields`, { slug: want.slug, type: want.type, label: want.label, required: Boolean(want.required), ...(validation ? { validation } : {}) });
		changed = true;
	}
	if (c.titleField && col.titleField !== c.titleField) {
		console.log(`== setting ${c.slug} titleField: ${c.titleField} ==`);
		await call("PUT", `/schema/collections/${c.slug}`, { titleField: c.titleField });
		changed = true;
	}
}
if (find(before.episodes, BOUND.slug)) console.log(`== ${BOUND.collection}.${BOUND.slug} already exists; skipping ==`);
else {
	const relation = find(await get(BOUND.bindTo[0]), BOUND.bindTo[1])?.validation?.relation;
	if (!relation) fail(`${BOUND.bindTo.join(".")} has no relation to bind ${BOUND.collection}.${BOUND.slug} to`);
	console.log(`== adding ${BOUND.collection}.${BOUND.slug} (bound to relation ${relation} as the child side) ==`);
	await call("POST", `/schema/collections/${BOUND.collection}/fields`, {
		slug: BOUND.slug, type: BOUND.type, label: BOUND.label, required: false,
		validation: { relation, relationSide: "child", multiple: true },
	});
	changed = true;
}

const after = await readAll();
for (const slug of Object.keys(after)) print("after", after[slug], slug);
for (const c of COLLECTIONS) {
	if (!after[c.slug]) fail(`${c.slug} does not exist after running`);
	for (const want of c.fields) if (!find(after[c.slug], want.slug)) fail(`${c.slug}.${want.slug} is not in the schema after running`);
	if (c.titleField && after[c.slug].titleField !== c.titleField) fail(`${c.slug} titleField is not set after running`);
}
if (!find(after.episodes, BOUND.slug)) fail(`${BOUND.collection}.${BOUND.slug} is not in the schema after running`);
checkAll(after, "Not as expected after running.");
console.log(changed ? "== done: schema changed ==" : "== done: nothing to change ==");
JS
