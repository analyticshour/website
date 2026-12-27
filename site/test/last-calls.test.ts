// The Last Calls catalog's query and filters (src/utils/last-calls.ts), on the
// tables the installed emdash version makes from the seed.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, test } from "node:test";
import { applySeed } from "emdash";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";
import { filterLastCalls, lastCallFilters, lastCallLinks, lastCallOptions, lastCallsUrl, recentLastCallLinks, type LastCallLink } from "../src/utils/last-calls.ts";
import type { Query } from "../src/utils/search.ts";

const dir = mkdtempSync(join(tmpdir(), "aph-last-calls-"));
const emdash = new Kysely<any>({ dialect: createDialect({ url: `file:${join(dir, "test.db")}` }) });
let db: DatabaseSync;
const query: Query = async (sql) => db.prepare(sql).all() as any[];
let all: LastCallLink[];

const insert = (table: string, row: Record<string, string | number | null>) => {
	const full: Record<string, string | number | null> = { slug: row.id, status: "published", locale: "en", translation_group: row.id, ...row };
	db.prepare(`INSERT INTO ${table} (${Object.keys(full).join(", ")}) VALUES (${Object.keys(full).map(() => "?").join(", ")})`).run(...Object.values(full));
};
let n = 0;
const refer = (relation: string, from: string, to: string) => {
	const { id } = db.prepare("SELECT id FROM _emdash_relations WHERE slug = ?").get(relation) as { id: string };
	db.prepare("INSERT INTO _emdash_content_references (id, relation_id, parent_group, child_group, sort_order) VALUES (?,?,?,?,0)").run(`r${n++}`, id, from, to);
};
const episode = (id: string, date: string, more = {}) => insert("ec_episodes", { id, title: `Episode ${id}`, published_at: date, ...more });
const call = (id: string, ep: string, giver_name: string, timestamp: string | null, more = {}) => {
	insert("ec_last_calls", { id, giver_name, giver_role: "host", timestamp, ...more });
	refer("last_calls_episode", id, ep);
};
const link = (id: string, ep: string | null, lastCall: string | null, position: number, more = {}) => {
	insert("ec_links", { id, label: `Link ${id}`, url: `https://x.example/${id}`, kind: "Article", position, ...more });
	if (ep) refer("links_episode", id, ep);
	if (lastCall) refer("links_last_call", id, lastCall);
};

before(async () => {
	await runMigrations(emdash);
	await applySeed(emdash, JSON.parse(readFileSync(new URL("../seed/seed.json", import.meta.url), "utf8")), { includeContent: false });
	db = new DatabaseSync(join(dir, "test.db"));
	episode("old", "2020-01-14T06:05:00.000Z", { episode_number: 130, title: "Data Stories with Nancy Duarte", legacy_path: "/2020/01/14/old/" });
	episode("new", "2026-06-30T05:05:00.000Z", { episode_number: 301 });
	episode("future", "2099-01-05T06:05:00.000Z");
	episode("scheduled", "2020-01-01T06:05:00.000Z", { status: "scheduled" });
	call("moe", "new", "Moe Kiss", "1:01:00");
	call("tim", "new", "Tim Wilson", "0:59:30");
	call("untimed", "new", "Ann Guest", null, { giver_role: "guest" });
	call("tim-guest", "old", "Tim Wilson", "0:50:00", { giver_role: "guest" });
	call("marten", "old", "Mårten Schultzberg", "0:51:00", { giver_role: "guest" });
	call("trashed", "old", "Trashed", "0:52:00", { deleted_at: "2026-01-01T00:00:00.000Z" });
	call("soon", "future", "Soon", "0:50:00");
	call("due", "scheduled", "Due", "0:50:00");
	link("m1", "new", "moe", 1, { kind: "Book", label: "Invisible Women by Caroline Criado Perez" });
	link("t2", "new", "tim", 4, { label: "AI on the air" });
	link("t1", "new", "tim", 3, { kind: "Other", label: "Fresh Air: a radio show" });
	link("u1", "new", "untimed", 2);
	link("o1", "old", "tim-guest", 1, { kind: null, label: "The Birth of a Word", last_status: "dead", archive_url: "https://web.archive.org/x" });
	link("o2", "old", "marten", 2);
	// None of these shows on an episode page's Last Calls box.
	link("plain", "new", null, 9);
	link("no-episode", null, "moe", 9);
	link("other-episode", "old", "moe", 9);
	link("draft", "new", "moe", 9, { status: "draft" });
	link("binned", "new", "moe", 9, { deleted_at: "2026-01-01T00:00:00.000Z" });
	link("no-label", "new", "moe", 9, { label: "" });
	link("no-url", "new", "moe", 9, { url: null });
	link("of-trashed", "old", "trashed", 9);
	link("not-out", "future", "soon", 1);
	link("not-out-2", "scheduled", "due", 1);
	all = await lastCallLinks(query);
});
after(async () => {
	db?.close();
	await emdash.destroy();
	rmSync(dir, { recursive: true, force: true });
});

const ids = (list: LastCallLink[]) => list.map((x) => x.id);
const ask = (search: string) => lastCallFilters(new URLSearchParams(search), lastCallOptions(all));
const find = (search: string) => ids(filterLastCalls(all, ask(search)));

test("lists public Last Call links only, newest episode first, in the order given", () => {
	assert.deepEqual(ids(all), ["t1", "t2", "m1", "u1", "o1", "o2"]);
	const dead = all.find((x) => x.id === "o1")!;
	assert.deepEqual([dead.day, dead.link.last_status, dead.link.archive_url, dead.episode.legacy_path], ["2020-01-14", "dead", "https://web.archive.org/x", "/2020/01/14/old/"]);
});

test("reads the database at most once a minute, and again after an error", async () => {
	let reads = 0;
	const counted: Query = async (sql, params) => (reads++, query(sql, params));
	await assert.rejects(recentLastCallLinks(async () => Promise.reject(new Error("down")), 0));
	assert.equal((await recentLastCallLinks(counted, 0)).length, all.length);
	await recentLastCallLinks(counted, 59_999);
	assert.equal(reads, 1);
	await recentLastCallLinks(counted, 60_000);
	assert.equal(reads, 2);
});

test("offers the kinds and people there are, a sometime guest with the hosts", () => {
	assert.deepEqual(lastCallOptions(all), { kinds: ["Article", "Book", "Other"], hosts: ["Moe Kiss", "Tim Wilson"], guests: ["Ann Guest", "Mårten Schultzberg"] });
	assert.deepEqual(lastCallOptions([]), { kinds: [], hosts: [], guests: [] });
});

test("filters by kind, person and date, together", () => {
	assert.deepEqual(find("kind=book"), ["m1"]);
	assert.deepEqual(find("person=Tim+Wilson"), ["t1", "t2", "o1"]);
	assert.deepEqual(find("person=Tim+Wilson&from=2026-01-01"), ["t1", "t2"]);
	assert.deepEqual(find("from=2020-01-14&to=2020-01-14"), ["o1", "o2"], "both days included");
	assert.deepEqual(find("to=2020-01-13"), []);
	assert.deepEqual(find("from=2021-01-01&to=2019-01-01"), ["o1", "o2"], "the wrong way round");
	assert.deepEqual(find("kind=Book&person=Tim+Wilson"), []);
});

test("searches titles, givers and episodes", () => {
	assert.deepEqual(find("q=invis+women"), ["m1"]);
	assert.deepEqual(find("q=AI"), ["t2"], "a short word is a whole word");
	assert.deepEqual(find("q=marten"), ["o2"], "without its accent");
	assert.deepEqual(find("q=M%C3%A5rten"), ["o2"]);
	assert.deepEqual(find("q=birth+of+the+word"), ["o1"], "small words don't count");
	assert.deepEqual(find("q=%23130"), ["o1", "o2"]);
	assert.deepEqual(find("q=episode+130"), ["o1", "o2"]);
	assert.deepEqual(find("q=book+moe"), ["m1"], "a kind");
	assert.deepEqual(find("q=duarte+wilson"), ["o1"]);
	assert.deepEqual(find("q=%25"), []);
});

test("drops what it can't use, and writes the shortest address", () => {
	assert.equal(lastCallsUrl(ask("q=&kind=Nope&person=Nobody&from=2026-02-30&to=soon")), "/last-calls/");
	assert.equal(lastCallsUrl(ask("q=+a+b+&kind=book&person=moe+kiss&from=2020-01-01&to="), 2), "/last-calls/?q=a+b&kind=Book&person=Moe+Kiss&from=2020-01-01&page=2");
});
