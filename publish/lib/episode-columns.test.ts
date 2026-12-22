// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { changed, COPIED, episodeDate, episodeLabel, readEntries, writeCopies } from "./episode-columns.ts";
import type { Run } from "./store.ts";

const LIVE = "2026-12-22T06:05:00.000Z";
const NEXT = "2027-01-05T06:05:00.000Z";

/** The columns of EmDash's tables this reads, with two episodes: #313 live, #314 scheduled. */
function site() {
	const db = new DatabaseSync(":memory:");
	const system = "id TEXT PRIMARY KEY, slug TEXT, status TEXT, version INTEGER DEFAULT 1, updated_at TEXT DEFAULT 'then', published_at TEXT, scheduled_at TEXT, deleted_at TEXT, live_revision_id TEXT, draft_revision_id TEXT, translation_group TEXT";
	db.exec(`
		CREATE TABLE ec_episodes (${system}, title TEXT, episode_number INTEGER);
		CREATE TABLE ec_links (${system}, label TEXT, url TEXT, position INTEGER, episode_label TEXT, episode_date TEXT);
		CREATE TABLE ec_last_calls (${system}, giver_name TEXT, episode_label TEXT, episode_date TEXT, link_titles TEXT);
		CREATE TABLE revisions (id TEXT PRIMARY KEY, data TEXT);
		CREATE TABLE _emdash_relations (id TEXT, slug TEXT);
		CREATE TABLE _emdash_content_references (relation_id TEXT, parent_group TEXT, child_group TEXT);
		INSERT INTO _emdash_relations VALUES ('r1','links_episode'),('r2','last_calls_episode'),('r3','links_last_call');
	`);
	const add = (table: string, row: Record<string, string | number | null>) => {
		const all = { slug: row.id, status: "published", translation_group: `g-${row.id}`, ...row };
		db.prepare(`INSERT INTO ${table} (${Object.keys(all).join(",")}) VALUES (${Object.keys(all).map(() => "?").join(",")})`).run(...(Object.values(all) as (string | number | null)[]));
	};
	const point = (relation: string, from: string, to: string) => db.prepare("INSERT INTO _emdash_content_references VALUES (?,?,?)").run(relation, `g-${from}`, `g-${to}`);
	add("ec_episodes", { id: "e313", title: "Year in Review", episode_number: 313, published_at: LIVE });
	add("ec_episodes", { id: "e314", title: "It's \"Next\"", episode_number: 314, status: "scheduled", scheduled_at: NEXT });
	add("ec_last_calls", { id: "c1", giver_name: "Tim" });
	for (const [id, label, position] of [["l1", "Zebra", 2], ["l2", "Aardvark", 3], ["l3", "In the notes", 1]] as const) add("ec_links", { id, label, position, url: `https://x/${id}` });
	add("ec_links", { id: "l4", label: "Next's link", position: 1 });
	point("r2", "c1", "e313");
	for (const l of ["l1", "l2", "l3"]) point("r1", l, "e313");
	point("r1", "l4", "e314");
	for (const l of ["l2", "l1"]) point("r3", l, "c1");
	const statements: string[] = [];
	const run: Run = async (sql, params) => {
		statements.push(sql);
		return db.prepare(sql).all(...params) as Record<string, unknown>[];
	};
	const row = (table: string, id: string) => ({ ...(db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown>) });
	const refresh = async () => {
		const todo = changed(await readEntries(run));
		await writeCopies(run, todo, 2); // small batches, so there are several
		return todo.map((c) => `${c.id}: ${c.fields.join(" ")}`).sort();
	};
	return { db, add, point, run, row, refresh, statements };
}

test("labels and dates", () => {
	assert.equal(episodeLabel(" Year in Review ", 313), "#313: Year in Review");
	assert.equal(episodeLabel("A bonus", null), "A bonus");
	assert.equal(episodeLabel(null, null), null);
	const e = { published_at: LIVE, scheduled_at: NEXT };
	assert.equal(episodeDate({ ...e, status: "published" }), LIVE);
	assert.equal(episodeDate({ ...e, status: "scheduled" }), NEXT);
	assert.equal(episodeDate({ ...e, status: "draft" }), null); // unpublished: no date, even with an old one
	assert.equal(episodeDate({ status: "scheduled", published_at: null, scheduled_at: null }), null);
});

test("the first run fills everything in, and a second writes nothing", async () => {
	const s = site();
	assert.equal((await s.refresh()).length, 5);
	const c = s.row("ec_last_calls", "c1");
	assert.equal(c.episode_label, "#313: Year in Review");
	assert.equal(c.episode_date, LIVE);
	assert.equal(c.link_titles, "Zebra; Aardvark"); // by position
	assert.equal(s.row("ec_links", "l4").episode_label, "#314: It's \"Next\"");
	assert.equal(s.row("ec_links", "l4").episode_date, NEXT);
	s.statements.length = 0;
	assert.deepEqual(await s.refresh(), []);
	assert.ok(!s.statements.some((q) => /UPDATE/.test(q)));
});

test("only the copied fields are written: version, dates, revisions, status and the episode stay", async () => {
	const s = site();
	const tables = { ec_links: ["l1", "l2", "l3", "l4"], ec_last_calls: ["c1"], ec_episodes: ["e313", "e314"] };
	const rest = () => Object.entries(tables).flatMap(([t, ids]) => ids.map((id) => Object.entries(s.row(t, id)).filter(([k]) => !["episode_label", "episode_date", "link_titles"].includes(k))));
	const before = JSON.stringify(rest());
	await s.refresh();
	assert.equal(JSON.stringify(rest()), before);
});

test("a changed title, date or link updates the records it affects, and only those", async () => {
	const s = site();
	await s.refresh();
	s.db.exec("UPDATE ec_episodes SET scheduled_at = '2027-01-19T06:05:00.000Z' WHERE id = 'e314'");
	assert.deepEqual(await s.refresh(), ["l4: episode_date"]);
	s.db.exec("UPDATE ec_episodes SET title = 'Renamed' WHERE id = 'e313'");
	assert.deepEqual(await s.refresh(), ["c1: episode_label", "l1: episode_label", "l2: episode_label", "l3: episode_label"]);
	s.db.exec("UPDATE ec_links SET label = 'Zebras' WHERE id = 'l1'");
	assert.deepEqual(await s.refresh(), ["c1: link_titles"]);
	s.db.exec("UPDATE ec_links SET deleted_at = 'now' WHERE id = 'l2'");
	assert.deepEqual(await s.refresh(), ["c1: link_titles"]);
	assert.equal(s.row("ec_last_calls", "c1").link_titles, "Zebras");
});

test("the same moment written another way, and blank instead of empty, are not differences", async () => {
	const s = site();
	s.add("ec_links", { id: "loose", label: "No episode", episode_label: "" });
	await s.refresh();
	s.db.exec("UPDATE ec_links SET episode_date = '2026-12-22T01:05:00-05:00' WHERE id = 'l1'");
	assert.deepEqual(await s.refresh(), []);
});

test("an episode not live yet: its latest saved title counts; a live one's unpublished title doesn't", async () => {
	const s = site();
	s.db.exec(`INSERT INTO revisions VALUES ('d1', '{"title":"Saved later"}'); UPDATE ec_episodes SET draft_revision_id = 'd1'`);
	await s.refresh();
	assert.equal(s.row("ec_links", "l4").episode_label, "#314: Saved later");
	assert.equal(s.row("ec_links", "l1").episode_label, "#313: Year in Review");
	s.db.exec(`UPDATE revisions SET data = '{"title":"Saved later","episode_number":null}'`); // its number cleared
	assert.deepEqual(await s.refresh(), ["l4: episode_label"]);
	assert.equal(s.row("ec_links", "l4").episode_label, "Saved later");
});

test("trash: trashed records are left alone, and a trashed episode's copies are cleared", async () => {
	const s = site();
	s.db.exec("UPDATE ec_links SET deleted_at = 'now' WHERE id = 'l3'");
	await s.refresh();
	assert.equal(s.row("ec_links", "l3").episode_label, null);
	s.db.exec("UPDATE ec_episodes SET deleted_at = 'now' WHERE id = 'e313'");
	assert.deepEqual(await s.refresh(), ["c1: episode_label episode_date", "l1: episode_label episode_date", "l2: episode_label episode_date"]);
	assert.equal(s.row("ec_links", "l1").episode_date, null);
});

test("nothing but the copied columns can be named in a write", async () => {
	const s = site();
	await s.refresh();
	const writes = s.statements.filter((q) => /UPDATE/.test(q));
	assert.equal(writes.length, 3); // four links in twos, one Last Call
	for (const q of writes) {
		const set = /SET ([\s\S]*?)\s+FROM/.exec(q)![1].split(", ").map((x) => x.split(" = ")[0]);
		const table = /UPDATE ec_(\w+)/.exec(q)![1] as keyof typeof COPIED;
		assert.deepEqual(set, [...COPIED[table]]);
	}
});
