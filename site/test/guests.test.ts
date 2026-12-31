import assert from "node:assert/strict";
import { test } from "node:test";
import { askedTerms, nameMatches, namesOr, sortGuests } from "../src/utils/guests.ts";

const known = [
	{ slug: "simo-ahava", label: "Simo Ahava" },
	{ slug: "dr-rebecca-goldin", label: "Dr. Rebecca Goldin" },
	{ slug: "barr-moses", label: "Barr Moses" },
];

test("?guest= picks known guests in the order asked, once each", () => {
	const r = askedTerms(new URLSearchParams("guest=barr-moses&guest=simo-ahava&guest=barr-moses"), "guest", known);
	assert.deepEqual(r.terms.map((g) => g.slug), ["barr-moses", "simo-ahava"]);
	assert.equal(r.unknown, false);
});

test("an unknown ?guest= is flagged, the known ones kept", () => {
	const r = askedTerms(new URLSearchParams("guest=nobody&guest=simo-ahava"), "guest", known);
	assert.deepEqual(r.terms.map((g) => g.slug), ["simo-ahava"]);
	assert.equal(r.unknown, true);
	assert.deepEqual(askedTerms(new URLSearchParams(""), "guest", known), { terms: [], unknown: false });
});

test("guests sort by last name", () => {
	assert.deepEqual(sortGuests(known).map((g) => g.label), ["Simo Ahava", "Dr. Rebecca Goldin", "Barr Moses"]);
});

test("names join with or", () => {
	assert.equal(namesOr(["A"]), "A");
	assert.equal(namesOr(["A", "B"]), "A or B");
	assert.equal(namesOr(["A", "B", "C"]), "A, B or C");
	assert.equal(namesOr([]), "");
});

test("typing narrows the guest list by the start of any word", () => {
	assert.ok(nameMatches("Barr Moses", ""));
	assert.ok(nameMatches("Barr Moses", "mos"));
	assert.ok(nameMatches("Barr Moses", "moses b"));
	assert.ok(nameMatches("José Núñez-O’Neil", "nunez o'n"));
	assert.ok(!nameMatches("Barr Moses", "oses"));
	assert.ok(!nameMatches("Barr Moses", "barr x"));
});
