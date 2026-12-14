#!/usr/bin/env bash
# deploy-production: site-schema-content
# Schema change 2026-12-12 (2): link kinds, Last Call timestamp, "yes, and" giver.
# See docs/requirements/last-calls-and-link-types.md.
#
#   links.kind choices become the closed list:
#     Book, Movie, Article, Video, Podcast, Paper/Research, Tool/Software,
#     Website, Course, Event, Other
#   and stored values from the first list (2026-12-12-create-links-and-last-calls.sh)
#   are remapped:
#     Film or TV → Movie         Paper → Paper/Research   App or tool → Tool/Software
#     Blog post → Article        Newsletter → Article     Talk → Video
#     Conference → Event         (Book, Article, Video, Podcast, Event, Other unchanged)
#   last_calls.timestamp  string  where the Last Call starts in the episode, e.g. "0:47:12"
#   links.added_by        string  who added a "yes, and" link during someone else's Last Call
#
# Order, so no link ever holds a value that isn't a choice: add the two
# fields; widen kind's choices to old + new; rewrite each link whose kind is
# an old value (content API, then publish); stop if any link still holds a
# value outside the new list; then narrow the choices to the new list.
#
# The emdash 1.7.1 CLI can't set a select's choices or write a reference-
# bound entry's data in bulk, so this script uses EmDash's APIs through the
# emdash package's own client (docs/decisions/0001-schema-changes-through-prs.md):
#   POST /_emdash/api/schema/collections/{slug}/fields              {slug, type, label}
#   PUT  /_emdash/api/schema/collections/links/fields/kind          {validation: {options}}
#   PUT  /_emdash/api/content/links/{id}                            {data}  (+ POST .../publish)
#
# Usage (run from the site directory, where the emdash package is installed):
#   EMDASH_TOKEN=... EMDASH_CONTENT_TOKEN=... ../schema/2026-12-12-link-kinds-timestamp-added-by.sh https://preview.example.com
#
# EMDASH_TOKEN needs schema:read and schema:write. EMDASH_CONTENT_TOKEN needs
# content:read and content:write (for the remap). Both are read from the
# environment only, never from arguments, and never printed. A local dev
# server (localhost / 127.0.0.1) needs neither: it uses the dev bypass.
# EMDASH_HEADERS (e.g. Cloudflare Access service-token headers, newline-
# separated "Name: Value") is sent with every request; never printed.
#
# Safe to rerun: when the fields exist, the choices are the new list and no
# link holds an old value, it changes nothing. Back up the target database
# before running this against production.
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
  [[ -n "${EMDASH_CONTENT_TOKEN:+x}" ]] || die "EMDASH_CONTENT_TOKEN is not set"
fi
[[ -n "${EMDASH_TOKEN:+x}" ]] && export EMDASH_TOKEN
[[ -n "${EMDASH_CONTENT_TOKEN:+x}" ]] && export EMDASH_CONTENT_TOKEN
[[ -n "${EMDASH_HEADERS:+x}" ]] && export EMDASH_HEADERS
[[ -f package.json && -d node_modules/emdash ]] || die "run this from the site directory"

export NODE_NO_WARNINGS=1
export SCHEMA_URL="$URL" SCHEMA_LOCAL="$is_local"

node --input-type=module - <<'JS'
import { EmDashClient } from "emdash/client";
import { customHeadersInterceptor, parseHeadersFromEnv } from "emdash/client/cf-access";

// Keep in step with KINDS in import/lib/links.ts.
const KINDS = ["Book", "Movie", "Article", "Video", "Podcast", "Paper/Research", "Tool/Software", "Website", "Course", "Event", "Other"];
const REMAP = {
	"Film or TV": "Movie",
	Paper: "Paper/Research",
	"App or tool": "Tool/Software",
	"Blog post": "Article",
	Newsletter: "Article",
	Talk: "Video",
	Conference: "Event",
};
const NEW_FIELDS = [
	{ collection: "last_calls", slug: "timestamp", type: "string", label: "Timestamp (e.g. 0:47:12)" },
	{ collection: "links", slug: "added_by", type: "string", label: "Added by (\"yes, and\")" },
];

const url = process.env.SCHEMA_URL;
const local = process.env.SCHEMA_LOCAL === "1";
const make = (token) =>
	new EmDashClient({
		baseUrl: url,
		...(local ? { devBypass: true } : { token }),
		interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
	});
const schema = make(process.env.EMDASH_TOKEN);
const content = make(process.env.EMDASH_CONTENT_TOKEN);

function fail(msg) {
	console.error(`error: ${msg}`);
	process.exit(1);
}

async function call(client, method, path, body) {
	const res = await client.requestRaw(method, path, body);
	const type = res.headers.get("content-type") ?? "";
	if (!type.includes("json")) fail(`${method} ${path}: ${url} answered HTTP ${res.status} with ${type || "no content type"}, not the EmDash API`);
	const json = await res.json();
	if (!res.ok) fail(`${method} ${path}: HTTP ${res.status} ${json?.error?.code ?? ""} ${json?.error?.message ?? ""}`);
	return json?.data ?? json;
}

async function get(slug) {
	const d = await call(schema, "GET", `/schema/collections/${slug}?includeFields=true`);
	return d.item;
}

const field = (col, slug) => col.fields.find((f) => f.slug === slug);

function print(label, links, lastCalls) {
	console.log(`== on ${url} (${label}) ==`);
	console.log(`  links.kind choices: ${(field(links, "kind")?.validation?.options ?? []).join(", ")}`);
	for (const f of NEW_FIELDS) {
		const col = f.collection === "links" ? links : lastCalls;
		const have = field(col, f.slug);
		console.log(`  ${f.collection}.${f.slug}: ${have ? `${have.type}, "${have.label}"` : "(missing)"}`);
	}
}

async function allLinks() {
	const out = [];
	for await (const it of content.listAll("links", { limit: 100 })) out.push(it);
	return out;
}
const countKinds = (items) => {
	const n = {};
	for (const it of items) {
		const k = it.data?.kind ?? "(none)";
		n[k] = (n[k] ?? 0) + 1;
	}
	return n;
};

// ---- before, and checks
let links = await get("links");
let lastCalls = await get("last_calls");
if (!links || !lastCalls) fail("the links and last_calls collections must exist (schema/2026-12-12-create-links-and-last-calls.sh). Nothing changed.");
const kind = field(links, "kind");
if (!kind || kind.type !== "select") fail("links.kind is not a select. Nothing changed.");
// Choices added later (schema/2026-12-12-link-kinds-person-organization-archive-url.sh)
// must not be dropped by rerunning this script.
const later = (kind.validation?.options ?? []).filter((k) => !KINDS.includes(k) && !(k in REMAP));
if (later.length) fail(`links.kind already has later choices (${later.join(", ")}): a newer schema script has run; nothing to do here. Nothing changed.`);
for (const f of NEW_FIELDS) {
	const col = f.collection === "links" ? links : lastCalls;
	const have = field(col, f.slug);
	if (have && have.type !== f.type) fail(`${f.collection}.${f.slug} exists as ${have.type}, expected ${f.type}. Nothing changed.`);
}
print("before", links, lastCalls);
const before = await allLinks();
console.log(`  links by kind: ${JSON.stringify(countKinds(before))}`);
const unknown = [...new Set(before.map((it) => it.data?.kind).filter((k) => k && !KINDS.includes(k) && !(k in REMAP)))];
if (unknown.length) fail(`links hold kind value(s) with no mapping: ${unknown.join(", ")}. Nothing changed.`);

let changed = false;

// ---- 1. new fields
for (const f of NEW_FIELDS) {
	const col = f.collection === "links" ? links : lastCalls;
	if (field(col, f.slug)) {
		console.log(`== ${f.collection}.${f.slug} already exists; skipping ==`);
		continue;
	}
	console.log(`== adding ${f.collection}.${f.slug} (${f.type}, optional, label "${f.label}") ==`);
	await call(schema, "POST", `/schema/collections/${f.collection}/fields`, { slug: f.slug, type: f.type, label: f.label, required: false });
	changed = true;
}

// ---- 2. widen the choices
const current = kind.validation?.options ?? [];
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const toRemap = before.filter((it) => it.data?.kind in REMAP);
if (toRemap.length && !KINDS.every((k) => current.includes(k))) {
	const wide = [...KINDS, ...current.filter((k) => !KINDS.includes(k))];
	console.log(`== widening links.kind choices for the remap: ${wide.join(", ")} ==`);
	await call(schema, "PUT", `/schema/collections/links/fields/kind`, { validation: { ...kind.validation, options: wide } });
	changed = true;
}

// ---- 3. remap stored values
if (toRemap.length) console.log(`== remapping ${toRemap.length} links ==`);
let done = 0;
for (const it of toRemap) {
	const next = REMAP[it.data.kind];
	const res = await call(content, "PUT", `/content/links/${encodeURIComponent(it.id)}`, { data: { ...it.data, kind: next } });
	const item = res.item;
	if (item.status !== "published" || item.draftRevisionId) await call(content, "POST", `/content/links/${encodeURIComponent(it.id)}/publish`, {});
	if (++done % 50 === 0) console.log(`  ${done} of ${toRemap.length}`);
	changed = true;
}

// ---- 4. verify, then narrow the choices
const after = await allLinks();
const left = after.filter((it) => it.data?.kind && !KINDS.includes(it.data.kind));
if (left.length) fail(`${left.length} links still hold a kind outside the new list (e.g. ${left[0].slug}: ${left[0].data.kind}); choices left widened.`);
const unpublished = after.filter((it) => it.status !== "published" || it.draftRevisionId);
if (unpublished.length) fail(`${unpublished.length} links are not published after the remap (e.g. ${unpublished[0].slug}).`);
links = await get("links");
if (!same(field(links, "kind").validation?.options ?? [], KINDS)) {
	console.log(`== setting links.kind choices: ${KINDS.join(", ")} ==`);
	await call(schema, "PUT", `/schema/collections/links/fields/kind`, { validation: { ...field(links, "kind").validation, options: KINDS } });
	changed = true;
}

// ---- after
links = await get("links");
lastCalls = await get("last_calls");
if (!same(field(links, "kind").validation?.options ?? [], KINDS)) fail("links.kind choices are not the new list after running");
for (const f of NEW_FIELDS) if (!field(f.collection === "links" ? links : lastCalls, f.slug)) fail(`${f.collection}.${f.slug} is missing after running`);
print("after", links, lastCalls);
console.log(`  links by kind: ${JSON.stringify(countKinds(after))}`);
console.log(changed ? "== done: changed ==" : "== done: nothing to change ==");
JS
