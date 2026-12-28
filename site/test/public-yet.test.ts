// One rule for "is this episode public yet?" (src/utils/public-yet.ts): its
// three forms give the same answers, and nothing on the site reads episodes
// around it. docs/decisions/0004-public-yet.md
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { applySeed } from "emdash";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";
import { NOT_FOR_VISITORS, onRequest } from "../src/middleware.ts";
import { isPublicYet, publicYetFilter, publicYetSql } from "../src/utils/public-yet.ts";
import { sitemapEpisodes } from "../src/utils/sitemap.ts";
import type { Query } from "../src/utils/search.ts";

const dir = mkdtempSync(join(tmpdir(), "aph-public-"));
const emdash = new Kysely<any>({ dialect: createDialect({ url: `file:${join(dir, "test.db")}` }) });
let db: DatabaseSync;
const query: Query = async (sql) => db.prepare(sql).all() as any[];

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const episodes: { id: string; status: string; date: string | null; trashed?: boolean; isPublic: boolean }[] = [
	{ id: "out", status: "published", date: "2020-01-01T06:05:00.000Z", isPublic: true },
	{ id: "just-out", status: "published", date: at(-1), isPublic: true },
	{ id: "in-a-minute", status: "published", date: at(1), isPublic: false },
	{ id: "next-month", status: "published", date: at(60 * 24 * 30), isPublic: false },
	{ id: "undated", status: "published", date: null, isPublic: false },
	// EmDash leaves the date empty until it publishes the episode.
	{ id: "scheduled", status: "scheduled", date: null, isPublic: false },
	{ id: "scheduled-again", status: "scheduled", date: "2020-01-01T06:05:00.000Z", isPublic: false },
	{ id: "draft", status: "draft", date: "2020-01-01T06:05:00.000Z", isPublic: false },
	{ id: "trashed", status: "published", date: "2020-01-01T06:05:00.000Z", trashed: true, isPublic: false },
];
const expected = episodes.filter((e) => e.isPublic).map((e) => e.id).sort();

before(async () => {
	await runMigrations(emdash);
	await applySeed(emdash, JSON.parse(readFileSync(new URL("../seed/seed.json", import.meta.url), "utf8")), { includeContent: false });
	db = new DatabaseSync(join(dir, "test.db"));
	for (const e of episodes)
		db.prepare("INSERT INTO ec_episodes (id, slug, status, locale, translation_group, published_at, deleted_at, title) VALUES (?,?,?,'en',?,?,?,?)").run(
			e.id, e.id, e.status, e.id, e.date, e.trashed ? "2026-01-01T00:00:00.000Z" : null, e.id,
		);
});
after(async () => {
	db?.close();
	await emdash.destroy();
	rmSync(dir, { recursive: true, force: true });
});

const ids = (rows: unknown[]) => (rows as { id: string }[]).map((r) => r.id).sort();

test("in SQL", () => {
	assert.deepEqual(ids(db.prepare(`SELECT e.id FROM ec_episodes e WHERE ${publicYetSql("e")}`).all()), expected);
});

test("as an EmDash collection filter", () => {
	// Written out as emdash 1.7.1's loader does it (src/loader.ts, buildFieldConditions): the status, the
	// trash, and a text comparison of the date. The loader itself needs Astro, so recheck it at upgrades.
	const { status, where } = publicYetFilter();
	assert.deepEqual(Object.keys(where), ["published_at"]);
	const rows = db.prepare("SELECT id FROM ec_episodes WHERE deleted_at IS NULL AND status = ? AND published_at <= ?").all(status, where.published_at.lte);
	assert.deepEqual(ids(rows), expected);
});

test("for one loaded entry", () => {
	const entries = episodes.filter((e) => !e.trashed).map((e) => ({ id: e.id, status: e.status, publishedAt: e.date ? new Date(e.date) : null }));
	assert.deepEqual(ids(entries.filter((e) => isPublicYet(e))), expected);
	assert.equal(isPublicYet({ status: "published", publishedAt: new Date(1000) }, new Date(1000)), true, "public from the very moment");
});

test("the sitemap lists public episodes only, without the noindex ones", async () => {
	assert.deepEqual(ids(await sitemapEpisodes(query)), expected);
	const [first] = await sitemapEpisodes(query);
	assert.match(first.lastmod, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
	db.prepare("INSERT INTO _emdash_seo (collection, content_id, seo_no_index) VALUES ('episodes', 'out', 1)").run();
	assert.deepEqual(ids(await sitemapEpisodes(query)), ["just-out"]);
});

test("EmDash's own search addresses are closed to visitors", async () => {
	const ask = async (routePattern: string, user?: object) =>
		((await onRequest({ routePattern, locals: { user } } as any, async () => new Response("through"))) as Response).status;
	for (const path of NOT_FOR_VISITORS) {
		assert.equal(await ask(path), 404, path);
		assert.equal(await ask(path, { id: "editor" }), 200, path);
	}
	assert.equal(await ask("/search"), 200);
	// Every search address EmDash leaves open to visitors is in the list.
	const auth = readFileSync(new URL("../node_modules/emdash/src/astro/middleware/auth.ts", import.meta.url), "utf8");
	const open = auth.slice(auth.indexOf("const PUBLIC_API_PREFIXES"), auth.indexOf("const DEV_PUBLIC_API_EXACT"));
	assert.deepEqual([...open.matchAll(/^\t"(\/_emdash\/api\/search[^"]*)"/gm)].map((m) => m[1]), NOT_FOR_VISITORS);
});

test("no page reads episodes around the rule", () => {
	const src = new URL("../src/", import.meta.url);
	const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(astro|ts)$/.test(f));
	const text = (f: string) => readFileSync(new URL(f.split("/").map(encodeURIComponent).join("/"), src), "utf8");
	// EmDash's own functions: only in utils/episodes.ts, behind publicEpisodes, getEpisode and findEpisodeByPath.
	assert.deepEqual(files.filter((f) => /getEmDash(Collection|Entry)(<[^(]*>)?\(\s*["']episodes["']/.test(text(f))), ["utils/episodes.ts"]);
	// SQL: only where publicYetSql is used.
	const sql = files.filter((f) => /\bec_episodes\b/.test(text(f)) && !f.endsWith("public-yet.ts"));
	assert.deepEqual(sql.sort(), ["utils/last-calls.ts", "utils/link-check.ts", "utils/search.ts", "utils/sitemap.ts"]);
	for (const f of sql) assert.match(text(f), /\$\{publicYetSql\(/, f);
});
