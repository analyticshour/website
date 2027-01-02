// node --test backup/lib/*.test.ts   (needs site/node_modules)
//
// The whole round trip on a database made by the installed EmDash: copy it the way D1's
// API would give it, turn the copy into SQL, load that into an empty database, compare.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import type { Run } from "../../publish/lib/store.ts";
import { checkCopy, copyDatabase, fingerprint, pieces, restoreSql, sortSchema } from "./copy.ts";
import { copyFiles, placeFor, putBack } from "./files.ts";
import { eastern, expired, isDue } from "./night.ts";

const dir = mkdtempSync(join(tmpdir(), "aph-backup-test-"));
const source = join(dir, "source.db");
const copy = join(dir, "copy.sqlite");
const fromSite = createRequire(new URL("../../site/package.json", import.meta.url));
const load = (name: string) => import(pathToFileURL(fromSite.resolve(name)).href);
const blocks = (text: string) => JSON.stringify([{ _type: "block", _key: "k", style: "normal", markDefs: [], children: [{ _type: "span", _key: "s", text, marks: [] }] }]);
// Longer than D1's 100,000-byte statements, with quotes, accents and emoji to cut between.
const long = `Tim's words: "naïve" 🎙️ it''s; -- not a comment\n`.repeat(6000);

/** Answers as D1's HTTP API does: JSON, blobs as arrays of bytes. */
const api = (db: DatabaseSync): Run => async (sql, params) =>
	JSON.parse(JSON.stringify(db.prepare(sql).all(...params), (_k, v) => (v instanceof Uint8Array ? [...v] : v)));

before(async () => {
	const { applySeed } = await load("emdash");
	const { runMigrations } = await load("emdash/db");
	const { createDialect } = await load("emdash/db/sqlite");
	const { Kysely } = await load("kysely");
	const emdash = new Kysely({ dialect: createDialect({ url: `file:${source}` }) });
	await runMigrations(emdash);
	await applySeed(emdash, JSON.parse(readFileSync(new URL("../../site/seed/seed.json", import.meta.url), "utf8")), { includeContent: false });
	await emdash.destroy();
	const db = new DatabaseSync(source);
	const episode = db.prepare("INSERT INTO ec_episodes (id, slug, status, locale, translation_group, published_at, title, episode_number, show_notes, transcript) VALUES (?,?,?,'en',?,'2020-01-01T06:05:00.000Z',?,?,?,?)");
	for (let i = 1; i <= 60; i++) episode.run(`e${i}`, `e${i}`, i === 60 ? "draft" : "published", `e${i}`, `Episode ${i}`, i, blocks("Notes"), blocks(i === 7 ? `${long} zanzibar` : "Short."));
	db.prepare("DELETE FROM ec_episodes WHERE id = 'e30'").run(); // a gap in the rowids
	const revision = db.prepare("INSERT INTO revisions (id, collection, entry_id, data) VALUES (?, 'episodes', 'e7', ?)");
	for (let i = 0; i < 5; i++) revision.run(`r${i}`, JSON.stringify({ transcript: blocks(long) }));
	db.exec("CREATE TABLE odd (a, b REAL, c BLOB, d TEXT)");
	db.prepare("INSERT INTO odd VALUES (?, ?, ?, ?), (NULL, 2, NULL, '')").run(9007199254740991, 0.1, Uint8Array.from([0, 255, 39]), "nul\0inside");
	db.close();
});
after(() => rmSync(dir, { recursive: true, force: true }));

test("a copy has every row, and a restore from it is the same, search included", async () => {
	const live = new DatabaseSync(source, { readOnly: true });
	const rows = await copyDatabase(api(live), copy);
	live.close();
	assert.equal(rows.get("ec_episodes"), 59);
	assert.equal(checkCopy(copy).publicEpisodes, 58);
	const tables = [...rows.keys()];
	assert.ok(tables.includes("users") && tables.includes("odd") && !tables.some((t) => t.startsWith("_emdash_fts_")));
	assert.deepEqual(fingerprint(copy, tables), fingerprint(source, tables));

	const statements = [...restoreSql(copy)];
	assert.ok(Math.max(...statements.map((s) => Buffer.byteLength(s))) < 100_000, "every statement fits in D1's limit");
	const restored = join(dir, "restored.db");
	const db = new DatabaseSync(restored);
	for (const s of statements) db.exec(s);
	const names = (d: DatabaseSync) => d.prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name").all();
	const was = new DatabaseSync(source, { readOnly: true });
	assert.deepEqual(names(db), names(was), "the same tables, indexes and triggers");
	was.close();
	assert.deepEqual(db.prepare("SELECT id FROM _emdash_fts_episodes WHERE _emdash_fts_episodes MATCH 'zanzibar'").all().map((r: any) => r.id), ["e7"]);
	assert.equal((db.prepare("SELECT count(*) AS n FROM _emdash_fts_episodes").get() as any).n, 59);
	db.close();
	assert.deepEqual(fingerprint(restored, tables), fingerprint(source, tables));
});

test("pages stay small: no jump after small rows, and a smaller one after any failure", async () => {
	const big = join(dir, "big.db");
	const db = new DatabaseSync(big);
	db.exec("CREATE TABLE ec_episodes (status, deleted_at); INSERT INTO ec_episodes VALUES ('published', NULL); CREATE TABLE revisions (data); CREATE INDEX i ON revisions (data)");
	const add = db.prepare("INSERT INTO revisions VALUES (?)");
	for (let i = 0; i < 400; i++) add.run("x".repeat(i < 40 ? 5 : 150_000));
	const plain = api(db);
	let largest = 0;
	let refused = 0;
	const run: Run = async (sql, params) => {
		const rows = await plain(sql, params);
		const size = JSON.stringify(rows).length;
		if (size > 8_000_000 && ++refused) throw new Error("D1 DB exceeded its memory limit and was reset");
		largest = Math.max(largest, size);
		return rows;
	};
	assert.equal((await copyDatabase(run, join(dir, "small.sqlite"))).get("revisions"), 400);
	assert.ok(refused <= 2 && largest < 8_000_000, `${refused} refused, largest ${largest}`);
	db.close();
});

test("a copy that loses rows, even a small table's, or isn't the site's, is refused", async () => {
	const live = new DatabaseSync(source, { readOnly: true });
	const plain = api(live);
	await assert.rejects(copyDatabase(async (sql, p) => (/SELECT rowid.*"odd"/.test(sql) || /SELECT .*"odd".*ORDER BY/.test(sql) ? [] : plain(sql, p)), join(dir, "lost.sqlite")), /odd: copied 0 of 2/);
	// Once is bad luck: the table is copied again.
	let empty = 1;
	assert.equal((await copyDatabase(async (sql, p) => (/"odd".*ORDER BY/.test(sql) && empty-- > 0 ? [] : plain(sql, p)), join(dir, "again.sqlite"))).get("odd"), 2);
	await assert.rejects(copyDatabase(async () => [], join(dir, "empty.sqlite")), /no tables/);
	live.close();
});

test("search tables' own parts and system tables are left out; WITHOUT ROWID stops the copy", () => {
	const t = (name: string, sql: string) => ({ type: "table", name, tbl_name: name, sql });
	const all = [t("a", "CREATE TABLE a (x)"), t("f", "CREATE VIRTUAL TABLE f USING fts5(x)"), t("f_data", "CREATE TABLE f_data (x)"), t("_cf_KV", "CREATE TABLE _cf_KV (x)"), t("f_other", "CREATE TABLE f_other (x)")];
	assert.deepEqual(sortSchema(all).tables.map((x) => x.name), ["a", "f_other"]);
	assert.throws(() => sortSchema([t("w", "CREATE TABLE w (x PRIMARY KEY) WITHOUT ROWID")]), /WITHOUT ROWID/);
});

test("text is cut between characters and comes back whole", () => {
	const parts = pieces(long, 1000);
	assert.equal(parts.join(""), long);
	assert.ok(parts.every((p) => Buffer.byteLength(p.replaceAll("'", "''")) <= 1000 && p.isWellFormed()));
});

test("due from 4:30 AM Eastern until the day's is done, in winter and summer", () => {
	const due = (iso: string, done?: string) => isDue(done, new Date(iso));
	assert.equal(due("2027-01-05T09:29:00Z"), false);
	assert.equal(due("2027-01-05T09:30:00Z"), true);
	assert.equal(due("2027-01-05T06:05:00Z"), false); // 1:05 AM, an episode's time
	assert.equal(due("2027-07-05T08:30:00Z"), true);
	assert.equal(due("2027-01-06T04:30:00Z", "2027-01-05"), false); // 11:30 PM the same day
	assert.equal(due("2027-01-06T09:30:00Z", "2027-01-05"), true);
	assert.equal(eastern(new Date("2027-01-05T05:10:00Z")).minute, 10);
});

test("only this database's copies over 30 days old are removed", () => {
	const names = ["db-2026-12-05.sqlite.gz", "db-2026-12-06.sqlite.gz", "db-2027-01-05.sqlite.gz", "db-x-2020-01-01.sqlite.gz", "notes.txt", "db-2020-01-01.sqlite.gz.partial"];
	assert.deepEqual(expired("db", names, new Date("2027-01-05T10:00:00Z")), ["db-2026-12-05.sqlite.gz"]);
});

test("media: pages of the list, only what's missing, nothing deleted, and back again", async () => {
	const store = new Map([["a.png", "aaa"], ["sub/b c.jpg", "bb"], ["backups/emdash.json", "no"]]);
	const puts: string[] = [];
	let failOnce = true;
	const fetcher = (async (url: string, init: RequestInit) => {
		assert.equal((init.headers as any).Authorization, "Bearer t");
		const u = new URL(url);
		const key = decodeURIComponent(u.pathname.split("/objects")[1].slice(1));
		if (init.method === "PUT") {
			puts.push(`${key} ${(init.headers as any)["Content-Type"]}`);
			store.set(key, String(init.body));
			return Response.json({ success: true });
		}
		if (key) return new Response(store.get(key));
		if (failOnce) return (failOnce = false), new Response("", { status: 503 });
		const at = Number(u.searchParams.get("cursor") ?? 0);
		const all = [...store];
		return Response.json({ result: all.slice(at, at + 1).map(([k, v]) => ({ key: k, size: v.length })), result_info: { is_truncated: at + 1 < all.length, cursor: String(at + 1) } });
	}) as unknown as typeof fetch;
	const bucket = { accountId: "x", name: "b", token: "t", fetcher, waitMs: 1 };
	const folder = join(dir, "media");
	assert.deepEqual(await copyFiles(bucket, folder, "2027-01-05"), { total: 2, copied: 2, failed: [] });
	assert.equal(readFileSync(join(folder, "sub/b c.jpg"), "utf8"), "bb");
	assert.ok(!existsSync(join(folder, "backups")));
	store.delete("a.png");
	store.set("sub/b c.jpg", "changed"); // the old copy stays beside it
	store.set("../out.png", "x"); // one bad file doesn't stop the rest
	store.set("z.png", "z");
	const again = await copyFiles(bucket, folder, "2027-01-06");
	assert.deepEqual([again.total, again.copied, again.failed.length], [3, 2, 1]);
	assert.equal(readFileSync(join(folder, "sub/b c.jpg"), "utf8"), "changed");
	assert.equal(readFileSync(join(folder, "sub/b c.jpg.replaced-2027-01-06"), "utf8"), "bb");
	assert.ok(existsSync(join(folder, "a.png")));
	writeFileSync(join(folder, ".DS_Store"), "x");
	assert.deepEqual(await putBack(bucket, folder, () => "image/png", true), ["a.png"]);
	assert.deepEqual(puts, []);
	await putBack(bucket, folder, () => "image/png", false);
	assert.deepEqual(puts, ["a.png image/png"]);
	assert.throws(() => placeFor(folder, "../out.png"), /unsafe/);
});
