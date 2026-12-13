// Step 2: transform the staged raw import into the clean `episodes` collection.
//
//   node import/transform.ts --db import/.work/raw.db --url http://localhost:4321 [--dry-run]
//   EMDASH_TOKEN=... EMDASH_HEADERS=... node import/transform.ts --url https://staging.example.com --dry-run
//
// Writes through EmDash's own content API, using the emdash package's client
// (resolved from site/node_modules). Never raw SQL against the target.
// Idempotent: each episode is matched by slug and compared field by field
// first; only missing or different entries are written, so a rerun changes
// nothing.
//
// Links: every links-list item becomes a record in the `links` collection
// (lib/links.ts) with its episode reference, matched by the slug
// "<episode slug>--link-<position>", so a rerun writes nothing. Links that
// point at an episode but match none of its records are listed, not deleted.
//
// Topics: each episode's terms in the `topics` taxonomy are set to its mapped
// WordPress tags plus the per-episode additions (lib/topics.ts).
//
// Media: each episode's featured image and its inline show-notes images are
// uploaded from the files stage.ts --media copied (only images an episode
// uses), matched on content hash so a rerun uploads nothing.
//
// Auth, as in the schema scripts: a localhost URL uses the dev bypass. Any
// other URL needs EMDASH_TOKEN (scopes content:read, content:write,
// schema:read, media:read and media:write) and EMDASH_HEADERS (newline-separated "Name: Value" pairs, e.g.
// the Cloudflare Access service-token headers), both from the environment
// only and never printed. Before reading or writing any episode it checks
// that the target's episodes collection has every field the import writes and
// SEO support; if not, it stops without writing anything.
//
// Also writes import/reports/episodes-<date>.md.

import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve, basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { readSource, compareSources, textLength, SOURCE_QUERY } from "./lib/compare.ts";
import { SourceLibrary, TargetLibrary, isUnresolved, imageFieldValue, imageBlock, mediaIdentity, type Unresolved } from "./lib/media.ts";
import { emptyStats, KINDS, type LinkRecord } from "./lib/links.ts";
import { TOPICS, unusedEpisodePaths } from "./lib/topics.ts";
import { mapPost, isSkip, SEO_DESCRIPTION_MAX, MIN_DRAFT_BODY_CHARS, TIM_PHOTO_CREDIT_BEFORE, type Mapped, type Skip, type RawPost } from "./lib/map-episode.ts";

const COLLECTION = "episodes";
const LINKS = "links";
const TAXONOMY = "topics";
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");

const { values: args } = parseArgs({
	options: {
		db: { type: "string", default: resolve(here, ".work", "raw.db") },
		"media-dir": { type: "string", default: resolve(here, ".work", "media") },
		url: { type: "string", default: "http://localhost:4321" },
		"dry-run": { type: "boolean", default: false },
		report: { type: "string" },
		"stale-note": { type: "string", multiple: true, default: [] },
		"source-label": { type: "string" },
		compare: { type: "string" },
		"compare-label": { type: "string" },
		"compare-note": { type: "string", multiple: true, default: [] },
		"media-note": { type: "string", multiple: true, default: [] },
	},
});
const url = args.url!.replace(/\/$/, "");
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
if (!/^https?:\/\/[^\s/]+$/.test(url)) die("--url must be an origin like https://example.com, with no path");
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url);
// Presence checks only: the values are never printed.
if (!isLocal && !process.env.EMDASH_TOKEN) die(`EMDASH_TOKEN is not set (required for a non-local --url)`);
if (!isLocal && !process.env.EMDASH_HEADERS) die(`EMDASH_HEADERS is not set (required for a non-local --url)`);
const today = new Date().toISOString().slice(0, 10);
const reportPath = args.report ?? resolve(here, "reports", `episodes-${today}.md`);

// ---------------------------------------------------------------------------
// Read and map

const db = new DatabaseSync(args.db!, { readOnly: true });
const rows = db
	.prepare(SOURCE_QUERY)
	.all() as RawPost[];
const mediaByKey = new Map(
	(db.prepare("SELECT storage_key, filename FROM media").all() as { storage_key: string; filename: string }[]).map((m) => [m.storage_key, m.filename]),
);
db.close();

const legacyPaths: Record<string, string> = JSON.parse(readFileSync(resolve(here, "data", "legacy-paths.json"), "utf8"));
const runAt = Date.now();
const linkStats = emptyStats();
const results = rows.map((r) => mapPost(r, legacyPaths, runAt, linkStats));
const episodes = results.filter((m): m is Mapped => !isSkip(m));
const skipped = results.filter(isSkip);
const titleOf = new Map(rows.map((r) => [r.slug, r.title]));

// ---------------------------------------------------------------------------
// Write through EmDash's client

type Item = {
	id: string;
	slug: string;
	status: string;
	data: Record<string, unknown>;
	publishedAt: string | null;
	scheduledAt: string | null;
	draftRevisionId: string | null;
	seo?: { description?: string | null };
	_rev?: string;
};

// Stable JSON for comparison (key order doesn't matter).
const canon = (v: unknown): string =>
	JSON.stringify(v, (_k, x) =>
		x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x,
	);

function differences(want: Mapped, have: Item): string[] {
	const out: string[] = [];
	const keys = new Set([...Object.keys(want.data), ...Object.keys(have.data ?? {})]);
	for (const k of keys) {
		// Images compare by the media item they point at: EmDash adds details
		// (dimensions, placeholders) to what is stored.
		const w = (want.data as Record<string, unknown>)[k] ?? null;
		const h = have.data?.[k] ?? null;
		const ident = k === "featured_image" || Array.isArray(w) || Array.isArray(h) ? mediaIdentity : (x: unknown) => x;
		if (canon(ident(w)) !== canon(ident(h))) out.push(k);
	}
	if ((want.seoDescription ?? null) !== (have.seo?.description ?? null)) out.push("seo.description");
	const now = Date.now();
	const scheduledAndDue = want.status === "scheduled" && want.scheduledAt && Date.parse(want.scheduledAt) <= now && have.status === "published";
	if (want.status !== have.status && !scheduledAndDue) out.push(`status ${have.status}→${want.status}`);
	if (want.status === "published" && want.publishedAt && Date.parse(want.publishedAt) !== Date.parse(have.publishedAt ?? "")) out.push("publishedAt");
	if (want.status === "scheduled" && have.status === "scheduled" && Date.parse(want.scheduledAt ?? "") !== Date.parse(have.scheduledAt ?? "")) out.push("scheduledAt");
	return out;
}

type Outcome = { slug: string; action: "created" | "updated" | "unchanged" | "would create" | "would update"; changed?: string[] };
const outcomes: Outcome[] = [];

const siteRequire = createRequire(resolve(repo, "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor, parseHeadersFromEnv } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const client = new EmDashClient({
	baseUrl: url,
	...(isLocal ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

/**
 * Stop before touching any episode unless the target can take what the import
 * writes: every data field, and SEO. Runs in --dry-run too.
 */
async function preflight() {
	const res = await client.requestRaw("GET", `/schema/collections/${COLLECTION}?includeFields=true`);
	const type = res.headers.get("content-type") ?? "";
	if (!type.includes("json")) {
		die(`${url} answered HTTP ${res.status} with ${type || "no content type"}, not the EmDash API (are the Access headers right?)`);
	}
	const body = await res.json().catch(() => null);
	if (!res.ok) {
		const err = body?.error ?? {};
		const hint = err.code === "INSUFFICIENT_SCOPE" ? " (the token needs schema:read to check the episodes fields)" : "";
		die(`reading the ${COLLECTION} schema failed: HTTP ${res.status} ${err.code ?? ""} ${err.message ?? ""}${hint}`.replace(/\s+/g, " "));
	}
	const col = body?.data?.item ?? body?.item;
	const have = new Set<string>((col?.fields ?? []).map((f: { slug: string }) => f.slug));
	const needed = [...new Set(episodes.flatMap((m) => Object.keys(m.data)))].sort();
	const missing = needed.filter((f) => !have.has(f));
	if (missing.length) die(`${url}: the ${COLLECTION} collection has no field(s) ${missing.join(", ")}; nothing was written. Run the schema scripts first (episodes.title: schema/2026-12-11-add-episode-title.sh).`);
	// hasSeo is what the content API checks before storing or returning SEO;
	// the admin's `supports` list can disagree with it (on staging it lacks "seo").
	if (col?.hasSeo !== true) die(`${url}: the ${COLLECTION} collection has SEO turned off (hasSeo is not true); nothing was written.`);
	console.log(`preflight: ${url} ${COLLECTION} has all ${needed.length} fields the import writes, and SEO`);

	const lres = await client.requestRaw("GET", `/schema/collections/${LINKS}?includeFields=true`);
	if (lres.status === 404) die(`${url}: there is no ${LINKS} collection; nothing was written. Run schema/2026-12-12-create-links-and-last-calls.sh first.`);
	const lbody = await lres.json().catch(() => null);
	if (!lres.ok) die(`reading the ${LINKS} schema failed: HTTP ${lres.status} ${lbody?.error?.code ?? ""} ${lbody?.error?.message ?? ""}`.replace(/\s+/g, " "));
	const lcol = lbody?.data?.item ?? lbody?.item;
	const lfields = new Map<string, { type: string; validation?: { relation?: string; targetCollection?: string; options?: string[] } }>(
		(lcol?.fields ?? []).map((f: { slug: string }) => [f.slug, f]),
	);
	const lmissing = ["episode", "label", "url", "kind", "position"].filter((f) => !lfields.has(f));
	if (lmissing.length) die(`${url}: the ${LINKS} collection has no field(s) ${lmissing.join(", ")}; nothing was written.`);
	const ep = lfields.get("episode")!;
	if (ep.type !== "reference" || ep.validation?.targetCollection !== COLLECTION || !ep.validation?.relation) die(`${url}: ${LINKS}.episode is not a reference to ${COLLECTION}; nothing was written.`);
	linksRelation = ep.validation.relation;
	const choices = new Set(lfields.get("kind")!.validation?.options ?? []);
	const badKinds = KINDS.filter((k) => !choices.has(k));
	if (badKinds.length) die(`${url}: ${LINKS}.kind lacks the choice(s) ${badKinds.join(", ")}; nothing was written.`);
	console.log(`preflight: ${url} ${LINKS} has the fields the import writes (episode: relation ${linksRelation})`);

	const run = "Run schema/2026-12-12-create-topics-taxonomy.sh first.";
	const def = (await client.taxonomies()).find((t: { name: string }) => t.name === TAXONOMY) as { collections?: string[] } | undefined;
	if (!def?.collections?.includes(COLLECTION)) die(`${url}: there is no ${TAXONOMY} taxonomy on ${COLLECTION}; nothing was written. ${run}`);
	for (const t of (await client.terms(TAXONOMY, { includeCounts: false })).items) termIds.set(t.slug, t.id);
	const noTerm = TOPICS.filter((t) => !termIds.has(t.slug));
	if (noTerm.length) die(`${url}: ${TAXONOMY} has no term(s) ${noTerm.map((t) => t.slug).join(", ")}; nothing was written. ${run}`);
	console.log(`preflight: ${url} ${TAXONOMY} has all ${TOPICS.length} topics`);
}
let linksRelation = "";
const termIds = new Map<string, string>();
await preflight();

// ---------------------------------------------------------------------------
// Media: resolve each episode's images to staged files, upload what the
// target lacks, and point featured_image and inline image blocks at it.

const sourceMedia = new SourceLibrary(args.db!, args["media-dir"]!);
const targetMedia = new TargetLibrary(client, Boolean(args["dry-run"]));
try {
	await targetMedia.load();
} catch (e: any) {
	die(`listing the target's media failed: ${e?.status ?? ""} ${e?.code ?? ""} ${e?.message ?? e} (the token needs media:read and media:write)`.replace(/\s+/g, " "));
}
type MediaNote = { slug: string; kind: "featured" | "inline"; ref: string; note: string };
const mediaMissing: (Unresolved & { slug: string; kind: "featured" | "inline" })[] = [];
const mediaNotes: MediaNote[] = [];
const featuredFilename = new Map<string, string>();
let inlinePlaced = 0;
for (const m of episodes) {
	if (m.info.featuredImageSrc) {
		const r = sourceMedia.resolve(m.info.featuredImageSrc);
		if (isUnresolved(r)) {
			mediaMissing.push({ ...r, slug: m.slug, kind: "featured" });
			m.info.issues.push(`featured image not found: ${r.reason}`);
		} else {
			const t = await targetMedia.ensure(r.media);
			m.data.featured_image = imageFieldValue(t, r.media.alt);
			featuredFilename.set(m.slug, r.media.filename);
			if (r.note) mediaNotes.push({ slug: m.slug, kind: "featured", ref: m.info.featuredImageSrc, note: r.note });
		}
	}
	if (m.info.inlineImages && m.data.show_notes) {
		const out = [];
		for (const b of m.data.show_notes) {
			if (b._type !== "image") {
				out.push(b);
				continue;
			}
			const asset = (b as { asset?: { url?: string; _ref?: string } }).asset ?? {};
			const ref = asset.url || asset._ref || "";
			const r = sourceMedia.resolve(ref);
			if (isUnresolved(r)) {
				mediaMissing.push({ ...r, slug: m.slug, kind: "inline" });
				m.info.issues.push(`inline image left out: ${r.reason}`);
				continue;
			}
			out.push(imageBlock(b, await targetMedia.ensure(r.media)));
			inlinePlaced++;
			if (r.note) mediaNotes.push({ slug: m.slug, kind: "inline", ref, note: r.note });
		}
		m.data.show_notes = out;
		if (!out.length) delete m.data.show_notes;
	}
}
const uploadCount = (a: string) => targetMedia.uploads.filter((u) => u.action === a).length;
console.log(
	`media: ${targetMedia.existingCount} file(s) already in the target; ${uploadCount(args["dry-run"] ? "would upload" : "uploaded")} ${args["dry-run"] ? "would be uploaded" : "uploaded"}${uploadCount("deduplicated by EmDash") ? `, ${uploadCount("deduplicated by EmDash")} deduplicated by EmDash` : ""}; ${featuredFilename.size} featured, ${inlinePlaced} inline, ${mediaMissing.length} not found`,
);

async function getItem(slug: string): Promise<Item | null> {
	const res = await client.requestRaw("GET", `/content/${COLLECTION}/${encodeURIComponent(slug)}`);
	if (res.status === 404) return null;
	if (!res.ok) await client.assertOk(res);
	const json = (await res.json()).data;
	return { ...json.item, _rev: json._rev };
}

async function setStatus(want: Mapped, item: Item) {
	const path = `/content/${COLLECTION}/${encodeURIComponent(item.id)}`;
	if (want.status === "published") {
		if (item.status !== "published" || item.draftRevisionId) await client.request("POST", `${path}/publish`, { publishedAt: want.publishedAt });
	} else if (want.status === "scheduled") {
		if (item.status !== "scheduled" || Date.parse(item.scheduledAt ?? "") !== Date.parse(want.scheduledAt!)) {
			await client.request("POST", `${path}/schedule`, { scheduledAt: want.scheduledAt });
		}
	} else if (item.status === "published") {
		await client.request("POST", `${path}/unpublish`);
	}
}

for (const want of episodes) {
	const have = await getItem(want.slug);
	const seo = { description: want.seoDescription };
	if (!have) {
		if (args["dry-run"]) {
			outcomes.push({ slug: want.slug, action: "would create" });
			continue;
		}
		const created = await client.request("POST", `/content/${COLLECTION}`, {
			slug: want.slug,
			status: "draft",
			data: want.data,
			seo,
			...(want.publishedAt ? { publishedAt: want.publishedAt } : {}),
		});
		await setStatus(want, { ...created.item, _rev: created._rev });
		outcomes.push({ slug: want.slug, action: "created" });
		continue;
	}
	const changed = differences(want, have);
	if (changed.length === 0) {
		outcomes.push({ slug: want.slug, action: "unchanged" });
		continue;
	}
	if (args["dry-run"]) {
		outcomes.push({ slug: want.slug, action: "would update", changed });
		continue;
	}
	// Fields absent from `want.data` are cleared with null.
	const data: Record<string, unknown> = { ...want.data };
	for (const k of Object.keys(have.data ?? {})) if (!(k in data)) data[k] = null;
	const updated = await client.request("PUT", `/content/${COLLECTION}/${encodeURIComponent(have.id)}`, {
		data,
		seo,
		_rev: have._rev,
		...(want.publishedAt ? { publishedAt: want.publishedAt } : {}),
	});
	await setStatus(want, updated.item);
	outcomes.push({ slug: want.slug, action: "updated", changed });
}

// Read back what EmDash holds, for the legacy_path check.
const stored: Item[] = [];
for await (const it of client.listAll(COLLECTION, { limit: 100 })) stored.push(it as Item);

// ---------------------------------------------------------------------------
// Topics: the episode's terms are exactly the mapped ones. Written apart from
// the episode's fields, so a topic change makes no new revision.

const topicOutcomes: Outcome[] = [];
async function syncEpisodeTopics(m: Mapped) {
	const epId = episodeId.get(m.slug);
	if (!epId) {
		topicOutcomes.push({ slug: m.slug, action: "would create" });
		return;
	}
	const path = `/content/${COLLECTION}/${encodeURIComponent(epId)}/terms/${TAXONOMY}`;
	const have: { id: string; slug: string }[] = (await client.request("GET", path)).terms;
	const add = m.topics.filter((s) => !have.some((t) => t.slug === s));
	const remove = have.filter((t) => !m.topics.includes(t.slug)).map((t) => t.slug);
	if (!add.length && !remove.length) {
		topicOutcomes.push({ slug: m.slug, action: "unchanged" });
		return;
	}
	const changed = [...add.map((s) => `+${s}`), ...remove.map((s) => `-${s}`)];
	if (args["dry-run"]) {
		topicOutcomes.push({ slug: m.slug, action: "would update", changed });
		return;
	}
	// `expected`: refuse to write if someone changed the terms since the read.
	await client.request("POST", path, { termIds: m.topics.map((s) => termIds.get(s)!), expected: have.map((t) => t.id) });
	topicOutcomes.push({ slug: m.slug, action: "updated", changed });
}

// ---------------------------------------------------------------------------
// Links

const linkSlug = (episodeSlug: string, position: number) => `${episodeSlug}--link-${position}`;
function linkData(r: LinkRecord): Record<string, unknown> {
	return { label: r.label, position: r.position, ...(r.url ? { url: r.url } : {}), ...(r.kind ? { kind: r.kind } : {}) };
}
const LINK_KEYS = ["label", "url", "kind", "position"];
type LinkOutcome = { slug: string; action: Outcome["action"]; changed?: string[] };
const linkOutcomes: LinkOutcome[] = [];
const linkExtras: { episode: string; slug: string; label: string }[] = [];

const haveLinks = new Map<string, Item>();
for await (const it of client.listAll(LINKS, { limit: 100 })) haveLinks.set((it as Item).slug, it as Item);
const linkById = new Map([...haveLinks.values()].map((it) => [it.id, it]));
const episodeId = new Map(stored.map((it) => [it.slug, it.id]));

/** Ids of the links whose episode reference points at this episode. */
async function linksPointingAt(id: string): Promise<Set<string>> {
	const out = new Set<string>();
	let cursor: string | undefined;
	do {
		const q = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
		const res = await client.request("GET", `/content/${COLLECTION}/${id}/references/${linksRelation}/parents?${q}`);
		for (const p of res.parents ?? []) out.add(p.id);
		cursor = res.nextCursor ?? undefined;
	} while (cursor);
	return out;
}

async function publishLink(item: Item) {
	if (item.status !== "published" || item.draftRevisionId) await client.request("POST", `/content/${LINKS}/${encodeURIComponent(item.id)}/publish`, {});
}

async function syncEpisodeLinks(m: Mapped) {
	const epId = episodeId.get(m.slug);
	const pointing = epId ? await linksPointingAt(epId) : new Set<string>();
	const wanted = new Set<string>();
	for (const r of m.info.links) {
		const slug = linkSlug(m.slug, r.position);
		wanted.add(slug);
		const data = linkData(r);
		const have = haveLinks.get(slug);
		if (!have) {
			if (args["dry-run"] || !epId) {
				linkOutcomes.push({ slug, action: "would create" });
				continue;
			}
			const created = await client.request("POST", `/content/${LINKS}`, { slug, status: "draft", data, references: { episode: [epId] } });
			await publishLink(created.item);
			linkOutcomes.push({ slug, action: "created" });
			continue;
		}
		const changed = LINK_KEYS.filter((k) => canon(data[k] ?? null) !== canon(have.data?.[k] ?? null));
		if (!epId || !pointing.has(have.id)) changed.push("episode");
		if (have.status !== "published" || have.draftRevisionId) changed.push(`status ${have.status}`);
		if (!changed.length) {
			linkOutcomes.push({ slug, action: "unchanged" });
			continue;
		}
		if (args["dry-run"] || !epId) {
			linkOutcomes.push({ slug, action: "would update", changed });
			continue;
		}
		const full: Record<string, unknown> = { ...data };
		for (const k of LINK_KEYS) if (!(k in full) && have.data?.[k] != null) full[k] = null;
		const updated = await client.request("PUT", `/content/${LINKS}/${encodeURIComponent(have.id)}`, { data: full, references: { episode: [epId] } });
		await publishLink(updated.item);
		linkOutcomes.push({ slug, action: "updated", changed });
	}
	for (const id of pointing) {
		const it = linkById.get(id);
		if (it && wanted.has(it.slug)) continue;
		linkExtras.push({ episode: m.slug, slug: it?.slug ?? id, label: String(it?.data?.label ?? "") });
	}
}

// A few episodes at a time: each link is two small requests, topics one or two.
const LINK_CONCURRENCY = 6;
{
	const queue = [...episodes];
	let done = 0;
	await Promise.all(
		Array.from({ length: LINK_CONCURRENCY }, async () => {
			for (let m = queue.shift(); m; m = queue.shift()) {
				await syncEpisodeTopics(m);
				await syncEpisodeLinks(m);
				if (++done % 50 === 0) console.log(`topics and links: ${done} of ${episodes.length} episodes checked`);
			}
		}),
	);
}
const summarize = (list: { action: string }[]) =>
	["created", "updated", "unchanged", "would create", "would update"]
		.map((a) => [a, list.filter((o) => o.action === a).length] as const)
		.filter(([, n]) => n > 0)
		.map(([a, n]) => `${n} ${a}`)
		.join(", ") || "none";
const linkRun = summarize(linkOutcomes);
const topicRun = summarize(topicOutcomes);
console.log(`topics: ${topicRun}`);
console.log(`links: ${linkRun}; ${linkExtras.length} not in the source (left in place)`);

// ---------------------------------------------------------------------------
// Report

const count = (f: (m: Mapped) => boolean) => episodes.filter(f).length;
const byStatus = (s: string) => count((m) => m.status === s);
const lines: string[] = [];
const L = (s = "") => lines.push(s);
const code = (s: string) => "`" + s.replace(/`/g, "'") + "`";

L(`# Episode import report (${isLocal ? "local dev server" : new URL(url).host}${args["dry-run"] ? ", dry run" : ""})`);
L();
L(`Generated ${today} by ${code("import/transform.ts")} from the staged raw import ${code(basename(args.db!))}${args["source-label"] ? ` (${args["source-label"]})` : ""}.`);
L(`Target: ${isLocal ? `a local dev server booted from ${code("site/seed/seed.json")}` : code(url)}${args["dry-run"] ? " (dry run: nothing written)" : ""}. Rules: see ${code("import/README.md")}.`);
L();
L(`## Counts`);
L();
L(`| | Episodes |`);
L(`|---|---:|`);
L(`| Source posts (not deleted) | ${rows.length} |`);
L(`| Imported | ${episodes.length} |`);
L(`| … published | ${byStatus("published")} |`);
L(`| … drafts | ${byStatus("draft")} |`);
L(`| … scheduled | ${byStatus("scheduled")} |`);
L(`| Skipped | ${skipped.length} |`);
L(`| Numbered episodes | ${count((m) => m.info.kind === "numbered")} |`);
L(`| Bonus (no episode_number) | ${count((m) => m.info.kind === "bonus")} |`);
L(`| Rebroadcasts (no episode_number) | ${count((m) => m.info.kind === "rebroadcast")} |`);
L(`| With transcript (legacy_machine) | ${count((m) => m.data.transcript_source === "legacy_machine")} |`);
L(`| Without transcript (none) | ${count((m) => m.data.transcript_source === "none")} |`);
L(`| With a featured image in the source | ${count((m) => Boolean(m.info.featuredImageSrc))} |`);
L(`| Without a featured image | ${count((m) => !m.info.featuredImageSrc)} |`);
L(`| featured_image set | ${featuredFilename.size} |`);
L(`| Inline show-notes images placed | ${inlinePlaced} (in ${count((m) => (m.data.show_notes ?? []).some((b) => b._type === "image"))} episodes) |`);
L(`| Images not found (left out) | ${mediaMissing.length} |`);
L(`| Yoast description in the source | ${count((m) => Boolean(m.info.seoDescriptionSource))} |`);
L(`| … imported as-is as the SEO description (≤${SEO_DESCRIPTION_MAX} characters) | ${count((m) => Boolean(m.seoDescription))} |`);
L(`| … left out, SEO description empty (over ${SEO_DESCRIPTION_MAX}) | ${count((m) => m.info.seoDescriptionSource.length > SEO_DESCRIPTION_MAX)} |`);
L(`| No Yoast description, SEO description empty | ${count((m) => !m.info.seoDescriptionSource)} |`);
L(`| With photo credit | ${count((m) => Boolean(m.data.photo_credit))} |`);
L(`| … "Tim Wilson" (published before ${TIM_PHOTO_CREDIT_BEFORE}) | ${count((m) => m.data.photo_credit === "Tim Wilson" && (m.publishedAt ?? "") < TIM_PHOTO_CREDIT_BEFORE)} |`);
L(`| With audio URL | ${count((m) => Boolean(m.data.audio_url))} |`);
L(`| With show notes | ${count((m) => Boolean(m.data.show_notes))} |`);
L(`| Links-list items | ${episodes.reduce((n, m) => n + m.info.linksCount, 0)} (in ${count((m) => m.info.linksCount > 0)} episodes) |`);
L(`| … as \`links\` records | ${episodes.reduce((n, m) => n + m.info.links.length, 0)} |`);
L(`| … items with no URL (kept, url empty) | ${linkStats.noUrl} |`);
L(`| … items with several links (one record per link) | ${linkStats.multiLinkItems} |`);
L(`| … records with a kind | ${episodes.reduce((n, m) => n + m.info.links.filter((r) => r.kind).length, 0)} |`);
L();
const runSummary = ["created", "updated", "unchanged", "would create", "would update"]
	.map((a) => [a, outcomes.filter((o) => o.action === a).length] as const)
	.filter(([, n]) => n > 0)
	.map(([a, n]) => `${n} ${a}`)
	.join(", ");
L(`Last run against ${code(url)}: episodes ${runSummary}; topics ${topicRun}; links ${linkRun}${linkExtras.length ? `; ${linkExtras.length} links not in the source (left in place, listed under Links)` : ""}.`);
L();

if (args.compare) writeComparison(args.compare, args["compare-label"] ?? code(basename(args.compare)));

L(`## Skipped`);
L();
L(`Rule: drafts with under ${MIN_DRAFT_BODY_CHARS} characters of body text are skipped, and so are the posts in ${code("drop_episodes")} (${code("import/data/topics.json")}).`);
L();
L(`| Slug | Title | Status | Reason |`);
L(`|---|---|---|---|`);
for (const s of skipped) L(`| ${code(s.slug)} | ${s.title} | ${s.status} | ${s.reason} |`);
L();
for (const note of args["stale-note"] ?? []) L(`- **Flag:** ${note}`);
if ((args["stale-note"] ?? []).length) L();

L(`## legacy_path check`);
L();
const pathEntries = Object.entries(legacyPaths);
const holders = new Map<string, Item[]>();
for (const it of stored) {
	const p = it.data?.legacy_path;
	if (typeof p === "string") holders.set(p, [...(holders.get(p) ?? []), it]);
}
const exactlyOne = pathEntries.filter(([, p]) => (holders.get(p) ?? []).length === 1);
const noEpisode = pathEntries.filter(([, p]) => (holders.get(p) ?? []).length === 0);
const several = pathEntries.filter(([, p]) => (holders.get(p) ?? []).length > 1);
const known = new Set(pathEntries.map(([, p]) => p));
const strayPaths = [...holders.keys()].filter((p) => !known.has(p));
const withoutPath = stored.filter((it) => typeof it.data?.legacy_path !== "string");
const wrongSlug = pathEntries.filter(([slug, p]) => (holders.get(p) ?? []).length === 1 && holders.get(p)![0].slug !== slug);
L(`Checked against the ${stored.length} entries EmDash holds after this run, not against the mapping.`);
L();
L(`| Check | Count |`);
L(`|---|---:|`);
L(`| Paths in ${code("legacy-paths.json")} (sitemap) | ${pathEntries.length} |`);
L(`| … held by exactly one episode | ${exactlyOne.length} |`);
L(`| … held by no episode | ${noEpisode.length} |`);
L(`| … held by more than one episode | ${several.length} |`);
L(`| … held by an episode whose slug differs from the sitemap's | ${wrongSlug.length} |`);
L(`| Episodes with a legacy_path not in the sitemap | ${strayPaths.length} |`);
L(`| Episodes without a legacy_path | ${withoutPath.length} |`);
L();
if (noEpisode.length) {
	L(`Sitemap paths with no episode:`);
	for (const [slug, p] of noEpisode) L(`- ${code(p)} (${code(slug)}${titleOf.has(slug) ? `, ${skipped.some((s) => s.slug === slug) ? "skipped" : "in source"}` : ", not in the source"})`);
	L();
}
for (const [slug, p] of several) L(`- ${code(p)} (${code(slug)}) is held by ${holders.get(p)!.map((i) => code(i.slug)).join(", ")}`);
for (const p of strayPaths) L(`- ${code(p)} is not in the sitemap (held by ${holders.get(p)!.map((i) => code(i.slug)).join(", ")})`);
if (withoutPath.length) {
	L(`Episodes without a legacy_path (not in the sitemap):`);
	for (const it of withoutPath) L(`- ${code(it.slug)} (${it.status})`);
	L();
}

L(`## Parser issues by episode`);
L();
L(`Everything the parser could not map cleanly. Content listed as "left out" is not in EmDash; the source keeps it.`);
L();
const withIssues = episodes.filter((m) => m.info.issues.length);
L(`| Episode | Issues |`);
L(`|---|---|`);
for (const m of withIssues) L(`| ${code(m.slug)} | ${m.info.issues.join("; ")} |`);
L();

L(`## SEO descriptions left out`);
L();
L(`Yoast's description is usually the episode blurb, not a meta description. Values over ${SEO_DESCRIPTION_MAX} characters were not imported (nothing is truncated); these episodes have an empty SEO description and need one written.`);
L();
L(`| Episode | Length | First 80 characters |`);
L(`|---|---:|---|`);
for (const m of episodes.filter((x) => x.info.seoDescriptionSource.length > SEO_DESCRIPTION_MAX)) {
	const src = m.info.seoDescriptionSource.replace(/\s+/g, " ");
	const first = [...src].slice(0, 80).join("");
	L(`| ${code(m.slug)} | ${m.info.seoDescriptionSource.length} | ${first.replace(/\|/g, "\\|")}… |`);
}
L();

L(`## Topics`);
L();
L(`Mapped from the WordPress tags plus per-episode additions (${code("import/data/topics.json")}). Categories are ignored.`);
L();
L(`| Topic | Episodes |`);
L(`|---|---:|`);
for (const t of TOPICS) L(`| ${t.name} | ${count((m) => m.topics.includes(t.slug))} |`);
L();
const noTopics = episodes.filter((m) => !m.topics.length);
L(`Episodes with no topics (${noTopics.length}): ${noTopics.map((m) => code(m.slug)).join(", ") || "none"}.`);
L();
const unusedPaths = unusedEpisodePaths(new Set(episodes.flatMap((m) => m.data.legacy_path ?? [])));
if (unusedPaths.length) {
	L(`Per-episode additions whose path is no imported episode's: ${unusedPaths.map(code).join(", ")}.`);
	L();
}

L(`## Links`);
L();
L(`Each links-list item is a \`links\` record (rules in ${code("import/lib/links.ts")}). A leading "(Book)" or "[Book]" sets the kind and leaves the label; a prefix that names no kind stays in the label.`);
L();
L(`| Kind | Records | Prefixes as written |`);
L(`|---|---:|---|`);
for (const k of KINDS) {
	const prefixes = [...linkStats.kinds].filter(([, v]) => v.kind === k).sort((a, b) => b[1].count - a[1].count);
	const n = episodes.reduce((t, m) => t + m.info.links.filter((r) => r.kind === k).length, 0);
	if (n) L(`| ${k} | ${n} | ${prefixes.map(([p, v]) => `${p} (${v.count})`).join(", ")} |`);
}
L(`| (none) | ${episodes.reduce((t, m) => t + m.info.links.filter((r) => !r.kind).length, 0)} | |`);
L();
const unmatched = [...linkStats.unmatchedPrefixes].sort((a, b) => b[1] - a[1]);
L(`Prefixes left in the label (no kind): ${unmatched.map(([p, n]) => `${p}${n > 1 ? ` (${n})` : ""}`).join(", ") || "none"}.`);
L();
const noUrl = episodes.flatMap((m) => m.info.links.filter((r) => !r.url).map((r) => ({ slug: m.slug, r })));
L(`Items with no URL (${noUrl.length}):`);
L();
for (const { slug, r } of noUrl) L(`- ${code(slug)} #${r.position}: ${r.label.replace(/\|/g, "\\|")}`);
L();
if (linkExtras.length) {
	L(`Links in EmDash that point at an episode but match none of its records (left in place):`);
	L();
	for (const x of linkExtras) L(`- ${code(x.episode)}: ${code(x.slug)} ${x.label}`);
	L();
}

L(`## Media`);
L();
L(`Featured images and inline show-notes images come from the raw import's media files (staged by ${code("stage.ts --media")}). Only images an imported episode uses are uploaded. Files are matched on content hash, so a file already in the target is reused and a rerun uploads nothing.`);
L();
L(`| | Files |`);
L(`|---|---:|`);
L(`| Files in the raw import's media | ${sourceMedia.size} |`);
L(`| Distinct files the episodes use | ${targetMedia.used.size} |`);
L(`| Already in the target before this run | ${targetMedia.existingCount} |`);
L(`| ${args["dry-run"] ? "Would be uploaded" : "Uploaded"} in this run | ${uploadCount(args["dry-run"] ? "would upload" : "uploaded")} |`);
if (uploadCount("deduplicated by EmDash")) L(`| Deduplicated by EmDash on upload | ${uploadCount("deduplicated by EmDash")} |`);
L();
for (const note of args["media-note"] ?? []) L(`- ${note}`);
if ((args["media-note"] ?? []).length) L();
L(`Images not found, left out:`);
L();
if (mediaMissing.length) {
	L(`| Episode | Kind | Source reference | Reason |`);
	L(`|---|---|---|---|`);
	for (const x of mediaMissing) L(`| ${code(x.slug)} | ${x.kind} | ${code(x.ref)} | ${x.reason} |`);
} else L(`None.`);
L();
if (mediaNotes.length) {
	L(`Matched by filename (the WordPress importer left the original URL in the post):`);
	L();
	for (const x of mediaNotes) L(`- ${code(x.slug)} (${x.kind}): ${code(x.ref)}: ${x.note}`);
	L();
}
L(`### Featured images`);
L();
L(`| Episode | Original filename |`);
L(`|---|---|`);
for (const m of episodes.filter((x) => featuredFilename.has(x.slug))) L(`| ${code(m.slug)} | ${code(featuredFilename.get(m.slug)!)} |`);
L();
const noImage = episodes.filter((x) => !x.info.featuredImageSrc);
L(`Without a featured image in the source (the site shows its navy tile): ${noImage.map((m) => code(m.slug)).join(", ") || "none"}.`);
L();


mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, lines.join("\n"));

console.log(`source posts: ${rows.length}, mapped: ${episodes.length}, skipped: ${skipped.length}`);
console.log(`run: episodes ${runSummary}; topics ${topicRun}; links ${linkRun}`);
for (const t of TOPICS) console.log(`  topic ${t.name}: ${count((m) => m.topics.includes(t.slug))}`);
console.log(`episodes with no topics: ${noTopics.map((m) => m.slug).join(", ") || "none"}`);
if (unusedPaths.length) console.log(`by_episode paths with no episode: ${unusedPaths.join(", ")}`);
for (const o of outcomes.filter((o) => o.changed)) console.log(`  ${o.action} ${o.slug}: ${o.changed!.join(", ")}`);
console.log(`legacy_path: ${exactlyOne.length}/${pathEntries.length} held by exactly one episode, ${noEpisode.length} by none, ${several.length} by several, ${strayPaths.length} stray`);
console.log(`report: ${reportPath}`);

// ---------------------------------------------------------------------------
// "Changes vs <older source>": both sources through the same mapping.

function writeComparison(olderDb: string, label: string) {
	const before = readSource(olderDb, legacyPaths, runAt);
	// Mapped afresh: the media pass above pointed this run's images at the target.
	const after = { rows, results: rows.map((r) => mapPost(r, legacyPaths, runAt)), mediaByKey };
	const c = compareSources(before, after);
	const stats = (rs: (Mapped | Skip)[], raw: RawPost[]) => {
		const eps = rs.filter((m): m is Mapped => !isSkip(m));
		const cnt = (f: (m: Mapped) => boolean) => eps.filter(f).length;
		const held = new Map<string, number>();
		for (const m of eps) if (m.data.legacy_path) held.set(m.data.legacy_path, (held.get(m.data.legacy_path) ?? 0) + 1);
		const rawStatus = (st: string) => raw.filter((r) => r.status === st).length;
		return [
			["Source posts (not deleted)", raw.length],
			["… published / draft / scheduled in the source", `${rawStatus("published")} / ${rawStatus("draft")} / ${rawStatus("scheduled")}`],
			["Imported", eps.length],
			["Skipped", rs.length - eps.length],
			["Numbered episodes", cnt((m) => m.info.kind === "numbered")],
			["With transcript", cnt((m) => m.data.transcript_source === "legacy_machine")],
			["With a featured image in the source", cnt((m) => Boolean(m.info.featuredImageSrc))],
			["Yoast description in the source", cnt((m) => Boolean(m.info.seoDescriptionSource))],
			["… imported as the SEO description", cnt((m) => Boolean(m.seoDescription))],
			["Without topics", cnt((m) => !m.topics.length)],
			["With photo credit", cnt((m) => Boolean(m.data.photo_credit))],
			["Links-list items", eps.reduce((n, m) => n + m.info.linksCount, 0)],
			["Episodes with parser issues", cnt((m) => m.info.issues.length > 0)],
			[`Sitemap paths (${Object.keys(legacyPaths).length}) held by exactly one episode`, Object.values(legacyPaths).filter((p) => held.get(p) === 1).length],
		] as const;
	};
	const sa = stats(before.results, before.rows);
	const sb = stats(after.results, after.rows);
	L(`## Changes vs ${label}`);
	L();
	L(`Both sources run through the same mapping rules (this commit's code), so these are differences in the source data only. Portable Text keys and media IDs differ between any two imports and are ignored; image references are compared by original filename.`);
	L();
	L(`| | ${label} | This source |`);
	L(`|---|---:|---:|`);
	for (let i = 0; i < sa.length; i++) L(`| ${sa[i][0]} | ${sa[i][1]} | ${sb[i][1]}${String(sa[i][1]) === String(sb[i][1]) ? "" : " ⟵"} |`);
	L();
	const list = (title: string, slugs: string[]) => L(`- **${title}:** ${slugs.length ? slugs.map(code).join(", ") : "none"}`);
	const detail = (slug: string) => {
		const m = c.mapB.get(slug) as Mapped;
		const was = c.mapA.get(slug);
		L(
			`  - ${code(slug)}: now ${m.status}${m.publishedAt ? ` ${m.publishedAt.slice(0, 10)}` : ""}, ${m.data.legacy_path ? `legacy_path ${code(m.data.legacy_path)}` : "no legacy_path"}; show notes ${textLength(m.data.show_notes).toLocaleString("en-US")} chars, transcript ${textLength(m.data.transcript).toLocaleString("en-US")} chars (${m.data.transcript_source}), photo credit ${m.data.photo_credit ? "set" : "none"}, ${m.info.linksCount} links-list items${was && isSkip(was) ? `. Before: skipped (${was.reason})` : ""}`,
		);
	};
	list("Added", c.added);
	c.added.forEach(detail);
	list("Removed", c.removed);
	list("Skipped before, imported now", c.nowImported);
	c.nowImported.forEach(detail);
	list("Imported before, skipped now", c.nowSkipped);
	L(`- **Changed (${c.changed.length}):**${c.changed.length ? "" : " none"}`);
	for (const e of c.changed) {
		L(`  - ${code(e.slug)}`);
		for (const line of e.changes) L(`    - ${line.replace(/\|/g, "\\|")}`);
	}
	L();
	for (const note of args["compare-note"] ?? []) L(`- ${note}`);
	if ((args["compare-note"] ?? []).length) L();
}
