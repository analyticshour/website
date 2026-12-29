// node --test import/lib/reviews.test.ts     The reviews here are made up.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { entryFor, excerpt, readFeed, sha256, type Pick } from "./reviews.ts";

const text = "One two three.\n\nFour five  six. Seven eight.";
const entry = (id: string) => ({ id: { label: id }, author: { name: { label: "Sample" } }, updated: { label: "2021-03-04T05:06:07-07:00" }, "im:rating": { label: "5" }, content: { label: text } });
const pick: Pick = { reviewer: "Sample", feed: "us", country: "US", id: "1", sha256: sha256(text), words: [[0, 3], [6, 8]] };

test("an excerpt has the review's own words, with … where it was cut", () => {
	assert.equal(excerpt(text, [[0, 3], [6, 8]]), "One two three. … Seven eight.");
	assert.equal(excerpt(text, [[0, 6]]), "One two three. Four five six.");
	for (const bad of [[[0, 9]], [[3, 3]], [[3, 5], [0, 2]]] as [number, number][][]) assert.throws(() => excerpt(text, bad));
});

test("a review becomes an entry only if it is still the one that was chosen", () => {
	const feed = readFeed({ feed: { entry: [entry("1"), entry("2")] } });
	assert.deepEqual(entryFor(pick, feed), { quote: "One two three. … Seven eight.", reviewer: "Sample", source: "Apple Podcasts", year: 2021, country: "US", active: true });
	assert.throws(() => entryFor({ ...pick, id: "3" }, feed), /not in Apple's feed/);
	assert.throws(() => entryFor({ ...pick, reviewer: "Other" }, feed), /name/);
	assert.throws(() => entryFor({ ...pick, sha256: "0" }, feed), /text has changed/);
});

test("a feed with one review, or none, is read too", () => {
	assert.equal(readFeed({ feed: { entry: entry("1") } }).length, 1);
	assert.equal(readFeed({ feed: {} }).length, 0);
});

test("the list has each review once, and a whole number of threes", () => {
	const picks = JSON.parse(readFileSync(new URL("../data/reviews.json", import.meta.url), "utf8")) as Pick[];
	assert.equal(new Set(picks.map((p) => p.id)).size, picks.length);
	assert.equal(picks.length % 3, 0);
	for (const p of picks) assert.match(p.sha256, /^[0-9a-f]{64}$/, p.reviewer);
});
