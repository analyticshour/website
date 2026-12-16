import assert from "node:assert/strict";
import { test } from "node:test";
import { guestSearch } from "../src/utils/old-guests.ts";

test("old guest pages go to a search for the guest's name", () => {
	assert.equal(guestSearch("aaron-dignan/"), "/search/?q=Aaron+Dignan");
	assert.equal(guestSearch("aaron-dignan"), "/search/?q=Aaron+Dignan");
	assert.equal(guestSearch("jd-long/page/2/"), "/search/?q=JD+Long");
	assert.equal(guestSearch("renee-cummings/"), "/search/?q=Ren%C3%A9e+Cummings");
	// Not in the list of names: someone added later.
	assert.equal(guestSearch("new-guest/"), "/search/?q=New+Guest");
});

test("campaign tags are kept, a q or page of their own is not", () => {
	assert.equal(guestSearch("jd-long/", new URLSearchParams("utm_source=x&q=other&page=3")), "/search/?q=JD+Long&utm_source=x");
});

test("paths that name no guest go nowhere", () => {
	for (const p of ["", "/", "a%20b/", "constructor--x", "<script>", "-"]) assert.equal(guestSearch(p), null, p);
	assert.equal(guestSearch("constructor"), "/search/?q=Constructor");
});
