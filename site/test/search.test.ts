// Fails when an emdash upgrade changes the search index that src/utils/search.ts
// reads, or the tables it joins (docs/decisions/0003-site-search.md).
//
// Builds a database with the installed emdash's own migrations, seed.json and
// index builder, checks the layout, then runs the site's search on it.
// Run by `npm test`, and by `npm run build` before building.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { after, before, test } from "node:test";
import { applySeed, FTSManager } from "emdash";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";
import { episodeNumber, matchExpressions, rebroadcastOf, searchEpisodes, searchPages, SearchUnavailableError, words, type Query } from "../src/utils/search.ts";

const dir = mkdtempSync(join(tmpdir(), "aph-search-"));
const file = join(dir, "test.db");
// The same database twice: EmDash writes through Kysely, the site's search reads.
const emdash = new Kysely<any>({ dialect: createDialect({ url: `file:${file}` }) });
let db: DatabaseSync;
// D1's ?1, ?2 as named parameters: older Node versions don't bind them by position.
const query: Query = async (sql, params = []) => {
	const statement = db.prepare(sql.replace(/\?(\d+)/g, ":p$1"));
	return (params.length ? statement.all(Object.fromEntries(params.map((p, i) => [`p${i + 1}`, p]))) : statement.all()) as any[];
};

const blocks = (...texts: string[]) =>
	JSON.stringify(texts.map((text, i) => ({ _type: "block", _key: `k${i}`, style: "normal", markDefs: [], children: [{ _type: "span", _key: `s${i}`, text, marks: [] }] })));

type Episode = { id: string; title: string; number?: number; notes?: string; transcript?: string; status?: string; date?: string };
function addEpisode(e: Episode) {
	db.prepare("INSERT INTO ec_episodes (id, slug, status, locale, translation_group, published_at, title, episode_number, show_notes, transcript) VALUES (?,?,?,'en',?,?,?,?,?,?)").run(
		e.id, e.id, e.status ?? "published", e.id, e.date ?? "2020-01-01T06:05:00.000Z", e.title, e.number ?? null, blocks(e.notes ?? "Show notes."), e.transcript ? blocks(e.transcript) : null,
	);
}
const ids = async (q: string) => (await searchEpisodes(query, q)).hits.map((h) => h.id);

before(async () => {
	await runMigrations(emdash);
	await applySeed(emdash, JSON.parse(readFileSync(new URL("../seed/seed.json", import.meta.url), "utf8")), { includeContent: false });
	db = new DatabaseSync(file);
	// Filler, so that no test word is in half the episodes (bm25 scores those 0).
	for (let i = 0; i < 12; i++) addEpisode({ id: `filler-${i}`, title: `Filler ${i}`, transcript: "Nothing to see here." });
	addEpisode({ id: "mix", title: "Media Mix Modeling", number: 180, transcript: "0:01 | Moe Kiss: We call it MMM Lite." });
	addEpisode({ id: "mentions-mix", title: "Year in Review", number: 235, transcript: "0:02 | Tim Wilson: Everybody is talking about MMM now." });
	addEpisode({ id: "notes", title: "Something Else", number: 20, notes: "All about <b>churn</b> today.", transcript: "Not much." });
	addEpisode({ id: "said", title: "Another One", number: 21, transcript: `churn ${"filler ".repeat(60)} rates` });
	addEpisode({ id: "original", title: "Conventional Wisdom with Emily Oster", number: 126, transcript: "Welcome Emily Oster." });
	addEpisode({ id: "again", title: "#126 (Rebroadcast): Conventional Wisdom with Emily Oster" });
	addEpisode({ id: "guest", title: "Data Stories with Nancy Duarte", number: 130, notes: "Slides and pregnancy.", transcript: `Nancy Duarte is here. ${"filler ".repeat(60)} On storytelling.` });
	addEpisode({ id: "phrase", title: "Unrelated", number: 22, transcript: "She said Nancy Duarte pregnancy once." });
	addEpisode({ id: "scheduled", title: "Media Mix Modeling, the Sequel", number: 313, status: "scheduled" });
	addEpisode({ id: "draft", title: "Media Mix Modeling, a Draft", status: "draft" });
	db.prepare("INSERT INTO ec_pages (id, slug, status, locale, translation_group, title, content) VALUES ('p1','faq','published','en','p1','FAQ',?)").run(blocks("How do I subscribe to the show?"));
	db.prepare("INSERT INTO ec_pages (id, slug, status, locale, translation_group, title, content) VALUES ('p2','propose-a-topic-confirmation','published','en','p2','Thank You',?)").run(blocks("Subscribe while you wait."));
});
after(async () => {
	db?.close();
	await emdash.destroy();
	rmSync(dir, { recursive: true, force: true });
});

test("the index tables have the columns search.ts reads", () => {
	const columns = (table: string) => (db.prepare("SELECT name FROM pragma_table_info(?) ORDER BY cid").all(table) as { name: string }[]).map((c) => c.name);
	const hint = "EmDash's search index changed: update src/utils/search.ts and docs/decisions/0003-site-search.md";
	assert.deepEqual(columns("_emdash_fts_episodes"), ["id", "locale", "title", "show_notes", "transcript"], hint);
	assert.deepEqual(columns("_emdash_fts_pages"), ["id", "locale", "title", "content"], hint);
	const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE name = '_emdash_fts_episodes'").get() as { sql: string }).sql;
	assert.match(sql, /USING fts5/i, hint);
	assert.match(sql, /tokenize='porter unicode61'/, hint);
	assert.match(sql, /id UNINDEXED/, hint);
	assert.doesNotMatch(sql, /content\s*=/, hint);
});

test("the index follows the episodes: plain text in, edits and trash too", async () => {
	const row = db.prepare("SELECT transcript FROM _emdash_fts_episodes WHERE id = 'mix'").get() as { transcript: string };
	assert.equal(row.transcript, "0:01 | Moe Kiss: We call it MMM Lite.");
	assert.deepEqual(await ids("zeitgeist"), []);
	db.prepare("UPDATE ec_episodes SET transcript = ? WHERE id = 'filler-1'").run(blocks("The zeitgeist."));
	assert.deepEqual(await ids("zeitgeist"), ["filler-1"]);
	db.prepare("UPDATE ec_episodes SET deleted_at = '2026-01-01' WHERE id = 'filler-1'").run();
	assert.deepEqual(await ids("zeitgeist"), []);
});

test("the index keeps working when its columns are in another order", async () => {
	// Staging's order: title was added after the others. rebuildIndex is what EmDash's switch calls.
	const manager = new FTSManager(emdash);
	const before = await ids("mmm");
	await manager.rebuildIndex("episodes", ["show_notes", "transcript", "title"]);
	assert.deepEqual(await ids("mmm"), before);
	const [hit] = (await searchEpisodes(query, "mmm lite")).hits;
	assert.equal(hit.snippetFrom, "transcript");
	await manager.rebuildIndex("episodes", ["title", "show_notes", "transcript"]);
});

test("title first, then description, then transcript; synonyms count; only published", async () => {
	assert.deepEqual(await ids("MMM"), ["mix", "mentions-mix"]);
	assert.deepEqual(await ids("media mix modeling"), ["mix", "mentions-mix"]);
	assert.deepEqual(await ids("churn"), ["notes", "said"]);
	// Both words are in the transcript, but far apart.
	assert.deepEqual(await ids("churn rates"), []);
});

test("an episode dated in the future is never found, whatever its status", async () => {
	const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
	for (const status of ["published", "scheduled", "draft"])
		addEpisode({ id: `future-${status}`, title: "Axolotl", number: 900, notes: "Axolotl.", transcript: "Axolotl.", status, date: at(60) });
	assert.equal((db.prepare("SELECT count(*) AS n FROM _emdash_fts_episodes WHERE _emdash_fts_episodes MATCH 'axolotl'").get() as { n: number }).n, 3, "they are in the index");
	for (const q of ["axolotl", "900", "#900"]) assert.deepEqual(await ids(q), [], q);
	// A rebroadcast to come isn't listed under its original either.
	addEpisode({ id: "future-again", title: "#180 (Rebroadcast): Media Mix Modeling", date: at(60) });
	assert.deepEqual((await searchEpisodes(query, "media mix modeling")).hits[0].rebroadcasts, []);
	// Found once the date has passed, with no other change.
	db.prepare("UPDATE ec_episodes SET published_at = ? WHERE id = 'future-published'").run(at(-1));
	assert.deepEqual(await ids("axolotl"), ["future-published"]);
	db.prepare("DELETE FROM ec_episodes WHERE id LIKE 'future-%'").run();
});

test("words split between title, description and transcript", async () => {
	assert.deepEqual(await ids("Nancy Duarte pregnancy"), ["guest", "phrase"]);
	const { hits } = await searchEpisodes(query, "Nancy Duarte storytelling");
	assert.deepEqual(hits.map((h) => h.id), ["guest"]);
	assert.ok(hits[0].snippet.some((s) => s.hit));
});

test("words near each other in a transcript beat words scattered from the title", async () => {
	db.prepare("UPDATE ec_episodes SET title = 'Quokka Street', transcript = ? WHERE id = 'filler-6'").run(blocks("Then narwhals."));
	db.prepare("UPDATE ec_episodes SET transcript = ? WHERE id = 'filler-7'").run(blocks("The narwhals had no quokka."));
	assert.deepEqual(await ids("narwhals quokka"), ["filler-7", "filler-6"]);
});

test("an episode number finds that episode", async () => {
	for (const q of ["180", "#180", "Episode 180"]) assert.equal((await ids(q))[0], "mix", q);
	assert.deepEqual(await ids("320"), []);
	assert.equal(episodeNumber("2024 survey"), null);
});

test("a rebroadcast goes under its original", async () => {
	const { hits, total } = await searchEpisodes(query, "Emily Oster");
	assert.equal(total, 1);
	assert.equal(hits[0].id, "original");
	assert.deepEqual(hits[0].rebroadcasts.map((r) => r.id), ["again"]);
	// The pair ranks by the better match of the two.
	db.prepare("UPDATE ec_episodes SET title = '#126 (Rebroadcast): Zebra' WHERE id = 'again'").run();
	db.prepare("UPDATE ec_episodes SET transcript = ? WHERE id = 'original'").run(blocks("Welcome Emily Oster. A zebra."));
	db.prepare("UPDATE ec_episodes SET show_notes = ? WHERE id = 'filler-5'").run(blocks("A zebra."));
	assert.deepEqual(await ids("zebra"), ["original", "filler-5"]);
	assert.equal(rebroadcastOf("#065 (Rebroadcast): Digital Analytics"), 65);
	assert.equal(rebroadcastOf("(Bonus) 2024 Listener Survey"), null);
});

test("topics match", async () => {
	const topic = db.prepare("SELECT id, label FROM taxonomies WHERE name = 'topics' LIMIT 1").get() as { id: string; label: string } | undefined;
	const term = topic ?? { id: "t1", label: "Privacy, Governance & Ethics" };
	if (!topic) db.prepare("INSERT INTO taxonomies (id, name, slug, label, locale, translation_group) VALUES ('t1','topics','privacy','Privacy, Governance & Ethics','en','t1')").run();
	db.prepare("INSERT INTO content_taxonomies (collection, entry_id, taxonomy_id) VALUES ('episodes','filler-3',?)").run(term.id);
	assert.deepEqual(await ids(term.label), ["filler-3"]);
});

test("pages are found, not the thank-you page", async () => {
	const pages = await searchPages(query, "subscribe");
	assert.deepEqual(pages.map((p) => p.slug), ["faq"]);
	assert.ok(pages[0].snippet.some((s) => s.hit && s.text === "subscribe"));
});

test("anything typed is safe to search", async () => {
	for (const q of ["", "   ", "???", "'", '"', "NOT", "a AND", "title:x", "(", "*", "NEAR(", "c++", "'; DROP TABLE x", "the", "🎧", "x".repeat(5000), "a ".repeat(500)]) await searchEpisodes(query, q);
	for (const p of [0, -1, NaN, 9999]) assert.equal((await searchEpisodes(query, "mmm", p)).page, 1);
	assert.deepEqual(words("Moe's book, Aurélie"), ["moe", "book", "aurélie"]);
	assert.match(matchExpressions(["ab", "testing"]).phrase, /"a b test"/);
});

test("an index EmDash made but didn't fill is reported, not \"no results\"", async () => {
	db.exec('DELETE FROM "_emdash_fts_episodes"');
	await assert.rejects(searchEpisodes(query, "mmm"), SearchUnavailableError);
});

test("search switched off is reported, not a crash", async () => {
	await new FTSManager(emdash).disableSearch("episodes");
	await assert.rejects(searchEpisodes(query, "mmm"), SearchUnavailableError);
});
