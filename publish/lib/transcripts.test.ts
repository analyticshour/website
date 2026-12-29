// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { alreadyFixed, batchProblems, editedAt, fileOf, fingerprint, fixWords, newTranscript, shared, textOf } from "./transcripts.ts";

const replaces = "0".repeat(32);
const batch = (...episodes: object[]) => ({ format: 1, approved: "2026-12-29", episodes });
const words = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `${w}${i}`).join(" ");
const turns = (...t: string[]) => t.map((x, i) => `00:0${i}:00.00 | Tim Wilson: ${x}`).join("\n");

test("a batch's rules", () => {
	assert.deepEqual(batchProblems(batch({ number: 90, replaces, other_episode: true, difference_pct: 93.9 }, { number: 277, replaces, fix: [["Moente", "Monte"]] })), []);
	assert.match(batchProblems({ ...batch({ number: 1, replaces, difference_pct: 5 }), approved: " " })[0], /approved/);
	assert.match(batchProblems(batch())[0], /at least one/);
	assert.match(batchProblems(batch({ number: 1, replaces, difference_pct: 5 }, { number: 1, replaces, difference_pct: 5 })).join(), /twice/);
	assert.match(batchProblems(batch({ number: 1, difference_pct: 5 }))[0], /fingerprint/);
	assert.match(batchProblems(batch({ number: 1, replaces, fix: [] }))[0], /fix/);
	assert.match(batchProblems(batch({ number: 1, replaces, difference_pct: 5, title: "x" }))[0], /unknown key title/);
	assert.match(batchProblems(batch(...Array.from({ length: 51 }, (_, i) => ({ number: i + 1, replaces, difference_pct: 5 })))).join(), /at most 50/);
	assert.match(batchProblems(batch(null as any))[0], /not an object/);
	for (const difference_pct of [undefined, null, -1, 101, "5"]) assert.match(batchProblems(batch({ number: 1, replaces, difference_pct }))[0], /difference_pct must be/);
	assert.equal(fileOf(7), "007.txt");
});

test("a fingerprint ignores formatting, not words", () => {
	assert.equal(fingerprint("00:01 | Tim: It’s  fine."), fingerprint("00:01 | Tim:\nits fine"));
	assert.notEqual(fingerprint("fine"), fingerprint("fined"));
	// process.py makes the same one: sha256 of "abc1", 32 hex digits.
	assert.equal(fingerprint("A b, C-1"), "dbfcfd0d87220f629339bd3adcf452d0");
});

test("a new transcript must look finished", () => {
	assert.equal(newTranscript(turns(words(600), words(600))).length, 2);
	assert.throws(() => newTranscript(turns("Hi.")), /only 1 words/);
	assert.throws(() => newTranscript(turns(words(1200)).replace("Tim Wilson", "SPEAKER_03")), /no name/);
	assert.throws(() => newTranscript(turns(words(600), words(600)).split("\n").reverse().join("\n")), /backwards/);
	assert.throws(() => newTranscript(`${words(1200)}`), /line 1/);
});

test("another episode's transcript shares almost nothing", () => {
	assert.equal(shared(turns(words(500)), turns(words(500))), 1);
	assert.equal(shared(turns(words(500)), turns(words(500, "other"))), 0);
	assert.equal(shared("", turns(words(500))), 0);
});

test("fixes change whole words only, and keep the formatting", () => {
	const blocks = [{ _type: "block", children: [{ text: "Moe:", marks: ["strong"] }, { text: " Moente Carlo, Moentes. $1", marks: [] }] }];
	const { blocks: out, count } = fixWords(blocks, [["Moente", "$&Monte"]]);
	assert.equal(count, 1);
	assert.equal(textOf(out), "Moe: $&Monte Carlo, Moentes. $1");
	assert.equal((out[0].children as any)[0].marks[0], "strong");
	assert.match(textOf(blocks), /Moente Carlo/); // the original is untouched
	// A rerun knows its own work, also when only a capital or a comma changed.
	const old = [{ children: [{ text: "ask tim or google" }] }];
	for (const pair of [["google", "Google"], ["tim", "tim,"]] as [string, string][]) {
		assert.equal(alreadyFixed(old, [pair], textOf(fixWords(old, [pair]).blocks)), true);
		assert.equal(alreadyFixed(old, [pair], textOf(old)), false);
	}
	assert.throws(() => fixWords(blocks, [["Absent", "x"]]), /isn't in/);
});

test("an edit since the import is found in the revisions", () => {
	const r = (createdAt: string, text: string, title = "") => ({ createdAt, data: { title, transcript: [{ children: [{ text }] }] } });
	assert.equal(editedAt([]), null);
	assert.equal(editedAt([r("2026-12-12T00:00:00Z", "a"), r("2026-12-15T00:00:00Z", "b")]), null); // the import's own runs
	assert.equal(editedAt([r("2026-12-22T00:00:00Z", "a", "new title"), r("2026-12-18T00:00:00Z", "a")]), null);
	assert.equal(editedAt([r("2026-12-22T00:00:00Z", "b"), r("2026-12-18T00:00:00Z", "a"), r("2026-12-23T00:00:00Z", "b")]), "2026-12-22T00:00:00Z");
	assert.equal(editedAt([r("2026-12-15 10:00:00", "a"), r("2026-12-18 20:00:00", "b")]), "2026-12-18 20:00:00"); // no zone: UTC
	assert.equal(editedAt([r("2026-12-15 10:00:00", "a"), r("2026-12-17 23:59:00", "b")]), null);
});
