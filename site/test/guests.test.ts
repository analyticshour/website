import assert from "node:assert/strict";
import { test } from "node:test";
import { askedGuests, namesAnd, namesOr, sortGuests } from "../src/utils/guests.ts";

const known = [
	{ slug: "simo-ahava", label: "Simo Ahava" },
	{ slug: "dr-rebecca-goldin", label: "Dr. Rebecca Goldin" },
	{ slug: "barr-moses", label: "Barr Moses" },
];

test("?guest= picks known guests in the order asked, once each", () => {
	const r = askedGuests(new URLSearchParams("guest=barr-moses&guest=simo-ahava&guest=barr-moses"), known);
	assert.deepEqual(r.guests.map((g) => g.slug), ["barr-moses", "simo-ahava"]);
	assert.equal(r.unknown, false);
});

test("an unknown ?guest= is flagged, the known ones kept", () => {
	const r = askedGuests(new URLSearchParams("guest=nobody&guest=simo-ahava"), known);
	assert.deepEqual(r.guests.map((g) => g.slug), ["simo-ahava"]);
	assert.equal(r.unknown, true);
	assert.deepEqual(askedGuests(new URLSearchParams(""), known), { guests: [], unknown: false });
});

test("guests sort by last name", () => {
	assert.deepEqual(sortGuests(known).map((g) => g.label), ["Simo Ahava", "Dr. Rebecca Goldin", "Barr Moses"]);
});

test("names join with or / and", () => {
	assert.equal(namesOr(["A"]), "A");
	assert.equal(namesOr(["A", "B"]), "A or B");
	assert.equal(namesOr(["A", "B", "C"]), "A, B or C");
	assert.equal(namesAnd(["A", "B", "C"]), "A, B and C");
	assert.equal(namesOr([]), "");
});
