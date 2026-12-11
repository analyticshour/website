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
// Auth, as in the schema scripts: a localhost URL uses the dev bypass. Any
// other URL needs EMDASH_TOKEN (scopes content:read, content:write and
// schema:read) and EMDASH_HEADERS (newline-separated "Name: Value" pairs, e.g.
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
import { mapPost, isSkip, SEO_DESCRIPTION_MAX, MIN_DRAFT_BODY_CHARS, TIM_PHOTO_CREDIT_BEFORE, type Mapped, type Skip, type RawPost } from "./lib/map-episode.ts";

const COLLECTION = "episodes";
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");

const { values: args } = parseArgs({
	options: {
		db: { type: "string", default: resolve(here, ".work", "raw.db") },
		url: { type: "string", default: "http://localhost:4321" },
		"dry-run": { type: "boolean", default: false },
		report: { type: "string" },
		"stale-note": { type: "string", multiple: true, default: [] },
		"source-label": { type: "string" },
		compare: { type: "string" },
		"compare-label": { type: "string" },
		"compare-note": { type: "string", multiple: true, default: [] },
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
const results = rows.map((r) => mapPost(r, legacyPaths, runAt));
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
		if (canon((want.data as Record<string, unknown>)[k] ?? null) !== canon(have.data?.[k] ?? null)) out.push(k);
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
}
await preflight();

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
L(`| Yoast description in the source | ${count((m) => Boolean(m.info.seoDescriptionSource))} |`);
L(`| … imported as-is as the SEO description (≤${SEO_DESCRIPTION_MAX} characters) | ${count((m) => Boolean(m.seoDescription))} |`);
L(`| … left out, SEO description empty (over ${SEO_DESCRIPTION_MAX}) | ${count((m) => m.info.seoDescriptionSource.length > SEO_DESCRIPTION_MAX)} |`);
L(`| No Yoast description, SEO description empty | ${count((m) => !m.info.seoDescriptionSource)} |`);
L(`| With photo credit | ${count((m) => Boolean(m.data.photo_credit))} |`);
L(`| … "Tim Wilson" (published before ${TIM_PHOTO_CREDIT_BEFORE}) | ${count((m) => m.data.photo_credit === "Tim Wilson" && (m.publishedAt ?? "") < TIM_PHOTO_CREDIT_BEFORE)} |`);
L(`| With audio URL | ${count((m) => Boolean(m.data.audio_url))} |`);
L(`| With show notes | ${count((m) => Boolean(m.data.show_notes))} |`);
L(`| Links-list items not imported (links collection is out of scope) | ${episodes.reduce((n, m) => n + m.info.linksCount, 0)} |`);
L();
const runSummary = ["created", "updated", "unchanged", "would create", "would update"]
	.map((a) => [a, outcomes.filter((o) => o.action === a).length] as const)
	.filter(([, n]) => n > 0)
	.map(([a, n]) => `${n} ${a}`)
	.join(", ");
L(`Last run against ${code(url)}: ${runSummary}.`);
L();

if (args.compare) writeComparison(args.compare, args["compare-label"] ?? code(basename(args.compare)));

L(`## Skipped`);
L();
L(`Rule: drafts with under ${MIN_DRAFT_BODY_CHARS} characters of body text are skipped.`);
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

L(`## Featured images (not uploaded)`);
L();
L(`Media upload is out of scope. The raw import holds each image as a file in its own media store; the original WordPress URL isn't recorded there, so this lists that store's media URL and the original filename.`);
L();
L(`| Episode | Raw-import media URL | Original filename |`);
L(`|---|---|---|`);
for (const m of episodes.filter((x) => x.info.featuredImageSrc)) {
	const src = m.info.featuredImageSrc!;
	L(`| ${code(m.slug)} | ${code(src)} | ${code(mediaByKey.get(basename(src)) ?? "?")} |`);
}
L();
const noImage = episodes.filter((x) => !x.info.featuredImageSrc);
L(`Without a featured image: ${noImage.map((m) => code(m.slug)).join(", ") || "none"}.`);
L();

mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, lines.join("\n"));

console.log(`source posts: ${rows.length}, mapped: ${episodes.length}, skipped: ${skipped.length}`);
console.log(`run: ${runSummary}`);
for (const o of outcomes.filter((o) => o.changed)) console.log(`  ${o.action} ${o.slug}: ${o.changed!.join(", ")}`);
console.log(`legacy_path: ${exactlyOne.length}/${pathEntries.length} held by exactly one episode, ${noEpisode.length} by none, ${several.length} by several, ${strayPaths.length} stray`);
console.log(`report: ${reportPath}`);

// ---------------------------------------------------------------------------
// "Changes vs <older source>": both sources through the same mapping.

function writeComparison(olderDb: string, label: string) {
	const before = readSource(olderDb, legacyPaths, runAt);
	const after = { rows, results, mediaByKey };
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
			["With photo credit", cnt((m) => Boolean(m.data.photo_credit))],
			["Links-list items not imported", eps.reduce((n, m) => n + m.info.linksCount, 0)],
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
