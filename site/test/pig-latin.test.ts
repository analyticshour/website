import assert from "node:assert/strict";
import { test } from "node:test";
import { pigLatin, pigLatinWord } from "../src/utils/pig-latin.ts";

test("consonants move to the end with ay; a vowel start gets way", () => {
	assert.equal(pigLatinWord("power"), "owerpay");
	assert.equal(pigLatinWord("string"), "ingstray");
	assert.equal(pigLatinWord("analytics"), "analyticsway");
	assert.equal(pigLatinWord("question"), "estionquay");
	assert.equal(pigLatinWord("rhythm"), "ythmrhay");
	assert.equal(pigLatinWord("hmm"), "hmmay");
});

test("capitals and apostrophes are kept", () => {
	assert.equal(pigLatinWord("Tim"), "Imtay");
	assert.equal(pigLatinWord("CEO"), "EOCAY");
	assert.equal(pigLatinWord("I"), "Iway");
	assert.equal(pigLatinWord("don't"), "on'tday");
	assert.equal(pigLatinWord("Michael’s"), "Ichael’smay");
});

test("letters with accents are letters, and accented vowels are vowels", () => {
	assert.equal(pigLatinWord("Søren"), "Ørensay");
	assert.equal(pigLatinWord("café"), "afécay");
	assert.equal(pigLatinWord("résumé"), "ésuméray");
	assert.equal(pigLatinWord("élan"), "élanway");
	assert.equal(pigLatin("Søren's café"), "Øren'ssay afécay");
	assert.equal(pigLatin("cafe\u0301"), "afécay");
	assert.equal(pigLatin("日本語"), "日本語ay");
});

test("only words change: numbers, punctuation and spacing stay", () => {
	assert.equal(pigLatin("Tim: So, in 2024 the A/B test… worked!"), "Imtay: Osay, inway 2024 ethay Away/Bay esttay… orkedway!");
	assert.equal(pigLatin("00:12:34\n\n— "), "00:12:34\n\n— ");
	assert.equal(pigLatin(""), "");
});
