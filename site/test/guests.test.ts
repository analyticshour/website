import assert from "node:assert/strict";
import { test } from "node:test";
import { askedGuests, guestsInTitle, namesOr, sortGuests } from "../src/utils/guests.ts";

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

test("names join with or", () => {
	assert.equal(namesOr(["A"]), "A");
	assert.equal(namesOr(["A", "B"]), "A or B");
	assert.equal(namesOr(["A", "B", "C"]), "A, B or C");
	assert.equal(namesOr([]), "");
});

test("the With line is left out only when the title names every guest", () => {
	const t = "#262: Fully Optimized Productivity with Aurélie Pols and Dr. Rebecca Goldin";
	assert.equal(guestsInTitle(t, ["Aurélie Pols", "Dr. Rebecca Goldin"]), true);
	assert.equal(guestsInTitle(t.replace("é", "e"), ["Aurélie Pols"]), true);
	assert.equal(guestsInTitle(t, ["Aurélie Pols", "Simo Ahava"]), false);
	assert.equal(guestsInTitle("#300: Jack O’Hagan on Data", ["Jack O'Hagan"]), true);
	assert.equal(guestsInTitle("#1: No guests", []), false);
	assert.equal(guestsInTitle("#184: Psychological Safety and Analytics with J.D. Long", ["JD Long"]), true);
});

