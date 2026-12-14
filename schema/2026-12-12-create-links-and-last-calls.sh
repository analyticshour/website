#!/usr/bin/env bash
# deploy-production: site-schema
# Schema change 2026-12-12: the "links" and "last_calls" collections.
#
#   last_calls (Last Calls / Last Call), no public route:
#     episode       reference → episodes
#     giver_role    select: host, guest
#     giver_name    string
#     description   text
#   links (Links / Link), no public route:
#     episode       reference → episodes
#     label         string
#     url           url
#     kind          select: the KINDS list in import/lib/links.ts
#     position      integer       order within the episode, from 1
#     last_call     reference → last_calls
#     last_checked  datetime      (emdash has no date-only type)
#     last_status   string
#   episodes, the other end of the two episode references (read-only views
#   for the episode page: a reference can't be queried from its target):
#     links         reference, bound to links.episode's relation
#     last_calls    reference, bound to last_calls.episode's relation
#
# All fields are optional. Both collections are kept in step with
# site/seed/seed.json.
#
# The emdash 1.7.1 CLI can't create a reference field (it can't send the
# target collection), set a select's choices, or make a collection without a
# public route, so this script calls EmDash's schema API through the emdash
# package's own client, as allowed in docs/decisions/0001-schema-changes-through-prs.md:
#   POST /_emdash/api/schema/collections                 {slug, label, labelSingular, routable, supports}
#   POST /_emdash/api/schema/collections/{slug}/fields   {slug, type, label, validation}
#   PUT  /_emdash/api/schema/collections/{slug}          {titleField}
# A reference field with validation.targetCollection gets a new relation; the
# episodes-side fields bind to that relation by its slug (relationSide child).
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... ../schema/2026-12-12-create-links-and-last-calls.sh https://preview.example.com
#
# The token needs the schema:read and schema:write scopes. It is read from the
# EMDASH_TOKEN environment variable only, never from an argument. A local dev
# server (localhost / 127.0.0.1) needs no token: it uses the dev bypass.
# EMDASH_HEADERS (e.g. Cloudflare Access service-token headers, newline-
# separated "Name: Value") is sent with every request; never printed.
#
# Safe to rerun: collections and fields are created only if missing. An
# existing field with a different type, target or choice list stops the
# script before anything changes. Back up the target database before running
# this against production.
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

// Keep in step with KINDS in import/lib/links.ts.
const KINDS = ["Book", "Article", "Podcast", "Video", "Blog post", "Newsletter", "Paper", "Talk", "Film or TV", "Conference", "Event", "App or tool", "Other"];

// Collections in creation order (last_calls first: links.last_call points at it).
const COLLECTIONS = [
	{
		slug: "last_calls",
		label: "Last Calls",
		labelSingular: "Last Call",
		titleField: "giver_name",
		fields: [
			{ slug: "episode", type: "reference", label: "Episode", target: "episodes" },
			{ slug: "giver_role", type: "select", label: "Giver role", options: ["host", "guest"] },
			{ slug: "giver_name", type: "string", label: "Giver name" },
			{ slug: "description", type: "text", label: "Description" },
		],
	},
	{
		slug: "links",
		label: "Links",
		labelSingular: "Link",
		titleField: "label",
		fields: [
			{ slug: "episode", type: "reference", label: "Episode", target: "episodes" },
			{ slug: "label", type: "string", label: "Label" },
			{ slug: "url", type: "url", label: "URL" },
			{ slug: "kind", type: "select", label: "Kind", options: KINDS },
			{ slug: "position", type: "integer", label: "Position in the episode" },
			{ slug: "last_call", type: "reference", label: "Last Call", target: "last_calls" },
			{ slug: "last_checked", type: "datetime", label: "Last checked" },
			{ slug: "last_status", type: "string", label: "Last status" },
		],
	},
];
// Fields on episodes that view the other end of a relation above.
const BOUND = [
	{ collection: "episodes", slug: "links", type: "reference", label: "Links", bindTo: ["links", "episode"] },
	{ collection: "episodes", slug: "last_calls", type: "reference", label: "Last Calls", bindTo: ["last_calls", "episode"] },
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
	return { res, json };
}

/** The collection with its fields, or null if it doesn't exist. Any other error stops the script. */
async function get(slug) {
	const { res, json } = await call("GET", `/schema/collections/${slug}?includeFields=true`);
	if (res.status === 404) return null;
	if (!res.ok) fail(`GET ${slug} schema: HTTP ${res.status} ${json?.error?.code ?? ""} ${json?.error?.message ?? ""}`);
	return json?.data?.item ?? json?.item;
}

async function send(method, path, body) {
	const { res, json } = await call(method, path, body);
	if (!res.ok) fail(`${method} ${path}: HTTP ${res.status} ${json?.error?.code ?? ""} ${json?.error?.message ?? ""}`);
	return json?.data?.item ?? json?.item;
}

function print(label, col, slug) {
	console.log(`== ${slug} on ${url} (${label}) ==`);
	if (!col) return console.log("  (collection does not exist)");
	console.log(`  routable: ${col.routable}  supports: ${JSON.stringify(col.supports)}  titleField: ${JSON.stringify(col.titleField ?? null)}`);
	for (const f of [...col.fields].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))) {
		const v = f.validation ?? {};
		const extra = f.type === "reference" ? ` → ${v.targetCollection} (relation ${v.relation}, ${v.relationSide})` : f.type === "select" ? ` [${(v.options ?? []).join(", ")}]` : "";
		console.log(`  ${f.slug.padEnd(16)} ${f.type.padEnd(13)} ${f.required ? "required" : "optional"}  ${f.label}${extra}`);
	}
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Stop (before any change) if an existing field differs from the spec. */
function check(collection, have, want, relation) {
	const v = have.validation ?? {};
	const where = `${collection}.${want.slug}`;
	if (have.type !== want.type) fail(`${where} exists as ${have.type}, expected ${want.type}. Nothing changed.`);
	if (want.target && v.targetCollection !== want.target) fail(`${where} points at ${v.targetCollection}, expected ${want.target}. Nothing changed.`);
	if (want.options && !same(v.options, want.options)) fail(`${where} has choices ${JSON.stringify(v.options)}, expected ${JSON.stringify(want.options)}. Nothing changed.`);
	if (relation && (v.relation !== relation || v.relationSide !== "child")) fail(`${where} is bound to ${v.relation} (${v.relationSide}), expected ${relation} (child). Nothing changed.`);
}

// ---- before, and checks of whatever already exists
const before = {};
for (const slug of [...COLLECTIONS.map((c) => c.slug), "episodes"]) {
	before[slug] = await get(slug);
	print("before", before[slug], slug);
}
if (!before.episodes) fail("the episodes collection does not exist. Nothing changed.");
for (const c of COLLECTIONS) {
	const col = before[c.slug];
	if (!col) continue;
	for (const want of c.fields) {
		const have = col.fields.find((f) => f.slug === want.slug);
		if (have) check(c.slug, have, want);
	}
}
for (const b of BOUND) {
	const have = before.episodes.fields.find((f) => f.slug === b.slug);
	if (!have) continue;
	const owner = before[b.bindTo[0]]?.fields.find((f) => f.slug === b.bindTo[1]);
	check(b.collection, have, { ...b, target: b.bindTo[0] }, owner?.validation?.relation);
}

// ---- changes
let changed = false;
for (const c of COLLECTIONS) {
	let col = before[c.slug];
	if (!col) {
		console.log(`== creating collection ${c.slug} ("${c.label}", singular "${c.labelSingular}", no public route) ==`);
		await send("POST", "/schema/collections", { slug: c.slug, label: c.label, labelSingular: c.labelSingular, routable: false, supports: ["revisions"] });
		changed = true;
		col = await get(c.slug);
	}
	for (const want of c.fields) {
		if (col.fields.some((f) => f.slug === want.slug)) {
			console.log(`== ${c.slug}.${want.slug} already exists; skipping ==`);
			continue;
		}
		const validation = want.target ? { targetCollection: want.target } : want.options ? { options: want.options } : undefined;
		console.log(`== adding ${c.slug}.${want.slug} (${want.type}${want.target ? ` → ${want.target}` : ""}, optional, label "${want.label}") ==`);
		await send("POST", `/schema/collections/${c.slug}/fields`, { slug: want.slug, type: want.type, label: want.label, required: false, ...(validation ? { validation } : {}) });
		changed = true;
	}
	if ((col.titleField ?? null) !== c.titleField) {
		console.log(`== setting ${c.slug} titleField: ${c.titleField} ==`);
		await send("PUT", `/schema/collections/${c.slug}`, { titleField: c.titleField });
		changed = true;
	}
}
for (const b of BOUND) {
	const episodes = await get(b.collection);
	if (episodes.fields.some((f) => f.slug === b.slug)) {
		console.log(`== ${b.collection}.${b.slug} already exists; skipping ==`);
		continue;
	}
	const owner = (await get(b.bindTo[0])).fields.find((f) => f.slug === b.bindTo[1]);
	const relation = owner?.validation?.relation;
	if (!relation) fail(`${b.bindTo.join(".")} has no relation to bind ${b.collection}.${b.slug} to`);
	console.log(`== adding ${b.collection}.${b.slug} (reference, bound to relation ${relation} as the child side, label "${b.label}") ==`);
	await send("POST", `/schema/collections/${b.collection}/fields`, {
		slug: b.slug, type: "reference", label: b.label, required: false,
		validation: { relation, relationSide: "child", multiple: true },
	});
	changed = true;
}

// ---- after: everything is there and as specified
const after = {};
for (const slug of [...COLLECTIONS.map((c) => c.slug), "episodes"]) after[slug] = await get(slug);
for (const c of COLLECTIONS) {
	const col = after[c.slug];
	if (!col) fail(`${c.slug} does not exist after running`);
	if (col.routable !== false) fail(`${c.slug} is routable after running`);
	for (const want of c.fields) {
		const have = col.fields.find((f) => f.slug === want.slug);
		if (!have) fail(`${c.slug}.${want.slug} is not in the schema after running`);
		check(c.slug, have, want);
	}
}
for (const b of BOUND) {
	const have = after.episodes.fields.find((f) => f.slug === b.slug);
	if (!have) fail(`${b.collection}.${b.slug} is not in the schema after running`);
	const owner = after[b.bindTo[0]].fields.find((f) => f.slug === b.bindTo[1]);
	check(b.collection, have, { ...b, target: b.bindTo[0] }, owner.validation.relation);
}
for (const slug of Object.keys(after)) print("after", after[slug], slug);
console.log(changed ? "== done: schema changed ==" : "== done: nothing to change ==");
JS
