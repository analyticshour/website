// One-time import of the WordPress pages into EmDash's `pages` collection.
//
//   node import/pages.ts --url http://localhost:4321 [--dry-run]
//
// Separate from transform.ts on purpose: pages are edited in the admin from
// then on. A page that already exists is never overwritten, with three
// exceptions: the starter template's placeholder About page is replaced, a
// page this import created but didn't get to publish is published, and the
// survey page gets its dataset if its attachment field is empty.
//
// Reads the raw import staged by stage.ts --media. Same --url rules, dev
// bypass, EMDASH_TOKEN and EMDASH_HEADERS as transform.ts.

import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { DATASET, HOST_PHOTOS, linkDataset, mapPage, PAGES, type RawPage } from "./lib/map-page.ts";
import { contentHash, imageBlock, isUnresolved, MEDIA_FILE_PREFIX, SourceLibrary, TargetLibrary, type SourceMedia } from "./lib/media.ts";
import { blockText, type PTBlock } from "./lib/wp-episode.ts";

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
	options: {
		db: { type: "string", default: resolve(here, ".work", "raw.db") },
		"media-dir": { type: "string", default: resolve(here, ".work", "media") },
		url: { type: "string", default: "http://localhost:4321" },
		"dry-run": { type: "boolean", default: false },
		report: { type: "string" },
	},
});
const url = args.url!.replace(/\/$/, "");
const dryRun = args["dry-run"]!;
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
if (!/^https?:\/\/[^\s/]+$/.test(url)) die("--url must be an origin like https://example.com, with no path");
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url);
// Presence checks only: the values are never printed.
if (!isLocal && !process.env.EMDASH_TOKEN) die("EMDASH_TOKEN is not set (required for a non-local --url)");
if (!isLocal && !process.env.EMDASH_HEADERS) die("EMDASH_HEADERS is not set (required for a non-local --url)");

// Map every page before touching the target, so a bad one stops the run.
const db = new DatabaseSync(args.db!, { readOnly: true });
const get = db.prepare("SELECT slug, status, title, content, published_at FROM ec_pages WHERE slug = ? AND deleted_at IS NULL");
const pages = PAGES.map((spec) => {
	const row = get.get(spec.source) as RawPage | undefined;
	if (!row || row.status !== "published") return die(`page ${spec.source} is not published in ${args.db}`);
	return mapPage(row, spec);
});
db.close();

const siteRequire = createRequire(resolve(here, "..", "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor, parseHeadersFromEnv } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const client = new EmDashClient({
	baseUrl: url,
	...(isLocal ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

const schema = await client.request("GET", "/schema/collections/pages?includeFields=true");
const fields = new Set((schema.item.fields as { slug: string }[]).map((f) => f.slug));
const attachmentField = (schema.item.fields as { id: string; slug: string; type: string }[]).find((f) => f.slug === "attachment");
if (attachmentField?.type !== "file") die("the pages collection has no attachment file field; nothing was written. Run schema/2026-12-12-add-page-attachment.sh first");
if (!fields.has("title") || !fields.has("content")) die("the pages collection lacks title or content; nothing was written");
if (schema.item.hasSeo !== true) die("the pages collection has SEO turned off; nothing was written");

// ---------------------------------------------------------------------------
// Which pages to write

type Item = { id: string; status: string; data: { title?: string; content?: PTBlock[]; attachment?: unknown }; publishedAt: string | null; draftRevisionId: string | null; _rev?: string };
async function getItem(slug: string): Promise<Item | null> {
	const res = await client.requestRaw("GET", `/content/pages/${encodeURIComponent(slug)}`);
	if (res.status === 404) return null;
	if (!res.ok) await client.assertOk(res);
	const json = (await res.json()).data;
	return { ...json.item, _rev: json._rev };
}
const STARTER_ABOUT = "This is the about page. Edit it in the admin panel or replace this template with your own design.";
const isStarter = (it: Item) => it.data.content?.length === 1 && blockText(it.data.content[0]) === STARTER_ABOUT;
const plain = (bs: PTBlock[] | undefined) => JSON.stringify((bs ?? []).map((b) => (b._type === "block" ? blockText(b) : b._type)));

const existing = new Map<string, Item | null>();
for (const p of pages) existing.set(p.slug, await getItem(p.slug));

// ---------------------------------------------------------------------------
// Media: the new host photos, and the survey questionnaire PDF

const source = new SourceLibrary(args.db!, args["media-dir"]!);
const target = new TargetLibrary(client, dryRun);
await target.load();

async function hostPhoto(name: string) {
	const filename = HOST_PHOTOS[name];
	if (!filename) return die(`no new photo for host "${name}"`);
	const path = resolve(here, "..", "site", "public", "hosts", filename);
	const src: SourceMedia = { storageKey: filename, filename, mimeType: "image/jpeg", width: 600, height: 600, alt: name, contentHash: contentHash(readFileSync(path)), path };
	return target.ensure(src);
}

const UPLOADS_RE = /^https?:\/\/(?:www\.)?analyticshour\.io\/wp-content\/uploads\//i;
async function withMedia(p: (typeof pages)[number]): Promise<PTBlock[]> {
	const out: PTBlock[] = [];
	for (const [i, b] of p.content.entries()) {
		if (b._type === "image") {
			// Only About has images: one per host, followed by the host's name.
			const name = blockText(p.content[i + 1] ?? { _type: "none" }).trim();
			out.push({ ...imageBlock({ _type: "image", _key: b._key, alt: name }, await hostPhoto(name)), displayWidth: 160, displayHeight: 160, alignment: "left" });
			continue;
		}
		const defs = (b.markDefs as { _type: string; _key: string; href?: string }[] | undefined) ?? [];
		const next = [];
		for (const d of defs) {
			if (!UPLOADS_RE.test(d.href ?? "")) {
				next.push(d);
				continue;
			}
			const r = source.resolve(d.href!);
			if (isUnresolved(r)) return die(`${p.slug}: ${r.reason}`);
			const t = await target.ensure(r.media);
			next.push({ ...d, href: `${MEDIA_FILE_PREFIX}${t.storageKey}` });
			p.notes.push(`${r.media.filename} is now in EmDash media`);
		}
		out.push(defs.length ? { ...b, markDefs: next } : b);
	}
	if (p.slug === "about") p.notes.push("old host pictures replaced with the new photos");
	return out;
}

// ---------------------------------------------------------------------------
// Write

const outcomes: string[] = [];
for (const p of pages) {
	const have = existing.get(p.slug) ?? null;
	const publish = (id: string) => client.request("POST", `/content/pages/${encodeURIComponent(id)}/publish`, { publishedAt: p.publishedAt });
	let action: string;
	if (have && !isStarter(have)) {
		if (have.status === "published" || have.data.title !== p.title || plain(have.data.content) !== plain(p.content)) action = `exists (${have.status}), left alone`;
		else {
			if (!dryRun) await publish(have.id);
			action = dryRun ? "would publish the unfinished draft" : "unfinished draft published";
		}
	} else {
		const body = { data: { title: p.title, content: await withMedia(p) }, seo: { title: p.seoTitle }, publishedAt: p.publishedAt };
		if (dryRun) action = have ? "would replace the starter page" : "would create";
		else if (have) {
			await client.request("PUT", `/content/pages/${encodeURIComponent(have.id)}`, { ...body, _rev: have._rev });
			await publish(have.id);
			action = "replaced the starter page";
		} else {
			const created = await client.request("POST", "/content/pages", { slug: p.slug, status: "draft", ...body });
			await publish(created.item.id);
			action = "created";
		}
		// Read back what EmDash holds.
		if (!dryRun) {
			const now = await getItem(p.slug);
			const same = JSON.stringify(now?.data.content?.map((b) => b._key)) === JSON.stringify(p.content.map((b) => b._key)) && plain(now?.data.content) === plain(p.content);
			if (now?.status !== "published" || now.data.title !== p.title || !same) die(`${p.slug}: what EmDash stored differs from what was sent`);
		}
	}
	outcomes.push(action);
	console.log(`${p.slug}: ${action}`);
}

// ---------------------------------------------------------------------------
// The survey dataset, through the attachment field

/** Never replaces an attachment, and never publishes someone's unfinished edit. */
async function attachDataset(): Promise<string> {
	const have = await getItem(DATASET.page);
	if (have?.data.attachment) return "already has an attachment, left alone";
	if (have && (have.status !== "published" || have.draftRevisionId)) return "NOT attached: the survey page has unpublished changes; publish or discard them and rerun";
	if (!have && !dryRun) return die(`${DATASET.page}: page not found`);
	const r = source.resolve(DATASET.source);
	if (isUnresolved(r)) return die(`dataset: ${r.reason}`);
	const t = await target.ensure(r.media, attachmentField!.id);
	if (dryRun || !have) return `would attach ${r.media.filename}`;
	// The value the admin's file field stores.
	const attachment = { id: t.id, provider: "local", filename: t.filename, mimeType: t.mimeType, ...(t.size ? { size: t.size } : {}), meta: { storageKey: t.storageKey } };
	const path = `/content/pages/${encodeURIComponent(have.id)}`;
	await client.request("PUT", path, { data: { attachment, content: linkDataset(have.data.content ?? []) }, _rev: have._rev });
	await client.request("POST", `${path}/publish`, { publishedAt: have.publishedAt });
	const now = await getItem(DATASET.page);
	const stored = now?.data.attachment as { meta?: { storageKey?: string } } | undefined;
	if (now?.status !== "published" || now.draftRevisionId || stored?.meta?.storageKey !== t.storageKey || now.data.title !== have.data.title || plain(now.data.content) !== plain(have.data.content))
		return die("the survey page is not as expected after attaching the dataset");
	return `attached ${t.filename}`;
}
const dataset = await attachDataset();
console.log(`dataset: ${dataset}`);
console.log(`media: ${target.uploads.map((u) => `${u.filename} ${u.action}`).join(", ") || "nothing to upload"}`);

if (args.report) {
	const lines = [
		`# Pages import report (${isLocal ? "local dev server" : new URL(url).host}${dryRun ? ", dry run" : ""})`,
		"",
		"One-time import by `import/pages.ts`. Rules: `import/README.md`, \"Pages\".",
		"",
		"| Page | WordPress page | Result | Blocks | Notes |",
		"|---|---|---|---:|---|",
		...pages.map((p, i) => `| /${p.slug}/ | /${p.source}/ | ${outcomes[i]} | ${p.content.length} | ${p.notes.join("; ")} |`),
		"",
		`Survey dataset (${DATASET.route}): ${dataset}.`,
		"",
	];
	writeFileSync(args.report, lines.join("\n"));
	console.log(`report: ${args.report}`);
}
