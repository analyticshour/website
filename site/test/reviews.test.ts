// Which listener reviews the home page shows (src/utils/review-rules.ts). The texts are made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { bareQuote, reviewOrigin, reviewsInTurn, type Review } from "../src/utils/review-rules.ts";
import { episodeTurn } from "../src/utils/sponsor-rules.ts";

const make = (n: number): Review[] => Array.from({ length: n }, (_, i) => ({ id: String.fromCharCode(97 + i), quote: `Quote ${i}`, reviewer: `Listener ${i}` }));
const ids = (list: Review[]) => list.map((r) => r.id).join("");
const at = (all: Review[], episode: number | null) => ids(reviewsInTurn(all, episodeTurn(episode)));

test("each episode takes the next three, and 12 last four episodes", () => {
	const sets = [313, 314, 315, 316].map((n) => at(make(12), n));
	assert.deepEqual([...sets].sort(), ["abc", "def", "ghi", "jkl"]);
	assert.equal(at(make(12), 317), sets[0]);
	assert.equal(at(make(12).reverse(), 313), sets[0], "whatever order they are read in");
});

test("any number from three up gives three different reviews, and shows them all in time", () => {
	for (const n of [3, 4, 5, 7, 13]) {
		const seen = new Set<string>();
		for (let ep = 300; ep < 300 + n; ep++) {
			const set = at(make(n), ep);
			assert.equal(new Set(set).size, 3, `${n} reviews, #${ep}`);
			for (const id of set) seen.add(id);
		}
		assert.equal(seen.size, n, `${n} reviews`);
	}
});

test("fewer than three active reviews shows none", () => {
	assert.equal(at([], 313), "");
	assert.equal(at(make(2), 313), "");
	const [a, b, c] = make(3);
	assert.equal(at([a, b, { ...c, active: false }], 313), "");
	assert.equal(at([a, b, { ...c, quote: " " }], 313), "");
	assert.equal(at([a, b, { ...c, active: null }], 313).length, 3);
});

test("an episode without a number, or a turn below zero, still gives three", () => {
	assert.equal(at(make(4), null), "abc");
	assert.equal(at(make(4), 0).length, 3);
});

test("the page adds the quotation marks once", () => {
	assert.equal(bareQuote(' "Great show" '), "Great show");
	assert.equal(bareQuote("“Great show”"), "Great show");
	assert.equal(bareQuote('"Great" and "funny"'), '"Great" and "funny"');
	assert.equal(bareQuote("Great show"), "Great show");
});

test("the line under the name has whichever parts there are", () => {
	const [r] = make(1);
	assert.equal(reviewOrigin({ ...r, source: "Apple Podcasts", country: "Germany", year: 2021 }), "Apple Podcasts, Germany · 2021");
	assert.equal(reviewOrigin({ ...r, source: "Apple Podcasts", year: 2024 }), "Apple Podcasts · 2024");
	assert.equal(reviewOrigin(r), "");
});
