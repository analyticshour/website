import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { askedHosts, currentHostsFirst, episodesWithAllHosts, hostNames } from "../src/utils/episode-hosts.ts";
import type { Query } from "../src/utils/search.ts";

const known = [
	{ slug: "jim-cain", label: "Jim Cain" },
	{ slug: "moe-kiss", label: "Moe Kiss" },
	{ slug: "tim-wilson", label: "Tim Wilson" },
];
const asked = (qs: string) => {
	const r = askedHosts(new URLSearchParams(qs), known);
	return [r.hosts.map((h) => h.slug).join(), r.all, r.tidy];
};

test("?host= and ?match=all", () => {
	assert.deepEqual(asked(""), ["", false, true]);
	assert.deepEqual(asked("host=tim-wilson&host=jim-cain"), ["tim-wilson,jim-cain", false, true]);
	assert.deepEqual(asked("host=tim-wilson&host=jim-cain&match=all"), ["tim-wilson,jim-cain", true, true]);
});

test("an address that says more than it needs to isn't tidy", () => {
	assert.deepEqual(asked("host=tim-wilson&host=jim-cain&match=any"), ["tim-wilson,jim-cain", false, false]);
	assert.deepEqual(asked("host=tim-wilson&match=all"), ["tim-wilson", false, false]);
	assert.deepEqual(asked("match=all"), ["", false, false]);
	assert.deepEqual(asked("host=nobody&host=tim-wilson"), ["tim-wilson", false, false]);
});

test("former hosts go last: no active entry by slug or name", () => {
	const active = [{ slug: "moe-kiss", name: "Moe K." }, { slug: "tim", name: "Tim Wilson" }];
	assert.deepEqual(currentHostsFirst(known, active).map((h) => [h.slug, h.former]), [["moe-kiss", false], ["tim-wilson", false], ["jim-cain", true]]);
});

test("names join with or, or with and", () => {
	assert.equal(hostNames(["A", "B", "C"], false), "A, B or C");
	assert.equal(hostNames(["A", "B", "C"], true), "A, B and C");
	assert.equal(hostNames(["A"], true), "A");
});

test("episodes with all of the hosts, not just any", async () => {
	const db = new DatabaseSync(":memory:");
	db.exec(`CREATE TABLE taxonomies (name TEXT, slug TEXT, translation_group TEXT);
		CREATE TABLE content_taxonomies (collection TEXT, entry_id TEXT, taxonomy_id TEXT);
		INSERT INTO taxonomies VALUES ('episode_hosts','jim-cain','J'), ('episode_hosts','moe-kiss','M'), ('episode_hosts','tim-wilson','T'), ('guests','moe-kiss','G');
		INSERT INTO content_taxonomies VALUES ('episodes','1','J'), ('episodes','1','T'), ('episodes','68','M'), ('episodes','68','T'),
			('episodes','200','J'), ('episodes','200','M'), ('episodes','200','T'), ('episodes','300','G'), ('episodes','300','T'), ('posts','9','J'), ('posts','9','T');`);
	const query: Query = async <T,>(sql: string, params: (string | number)[] = []) => db.prepare(sql).all(...params) as T[];
	assert.deepEqual((await episodesWithAllHosts(query, ["jim-cain", "tim-wilson"])).sort(), ["1", "200"]);
	assert.deepEqual(await episodesWithAllHosts(query, ["jim-cain", "moe-kiss"]), ["200"]);
	assert.deepEqual(await episodesWithAllHosts(query, ["moe-kiss", "tim-wilson"]), ["200", "68"]);
});

test("the backfill's hosts are the taxonomy's", () => {
	const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
	const terms = new Set(read("../seed/seed.json").taxonomies.find((t: { name: string }) => t.name === "episode_hosts").terms.map((t: { slug: string }) => t.slug));
	const episodes = Object.entries(read("../../import/data/episode-hosts.json").episodes as Record<string, string[]>);
	assert.equal(episodes.length, 325);
	for (const [slug, hosts] of episodes) assert.ok(hosts.length > 0 && hosts.every((h) => terms.has(h)), slug);
});
