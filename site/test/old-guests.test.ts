import assert from "node:assert/strict";
import { test } from "node:test";
import { guestFilter } from "../src/utils/old-guests.ts";

test("old guest pages go to the guest's episodes on /episodes/", () => {
	assert.equal(guestFilter("aaron-dignan/"), "/episodes/?guest=aaron-dignan");
	assert.equal(guestFilter("aaron-dignan"), "/episodes/?guest=aaron-dignan");
	assert.equal(guestFilter("JD-Long/page/2/"), "/episodes/?guest=jd-long");
	assert.equal(guestFilter("stacy-goers/"), "/episodes/?guest=stacey-goers");
	// Someone added later, or unknown: the filter drops a guest it doesn't know.
	assert.equal(guestFilter("new-guest/"), "/episodes/?guest=new-guest");
});

test("hosts go to the About page's hosts, and topics filed as guests to /episodes/", () => {
	for (const p of ["moe-kiss/", "val-kroll", "julie-hoyer/", "julie-hoyer-and-val-kroll/", "tim-wilson/", "michael-helbling/"]) assert.equal(guestFilter(p), "/about/#hosts", p);
	// A former host, not among them: to his return visit.
	assert.equal(guestFilter("jim-cain/"), "/2022/08/23/200-hey-jim-you-dont-look-a-day-over-200-episodes-with-jim-cain/");
	assert.equal(guestFilter("career-development/"), "/episodes/");
});

test("campaign tags are kept; a guest, topic or page of their own is not", () => {
	assert.equal(guestFilter("jd-long/", new URLSearchParams("utm_source=x&guest=other&topic=ai&page=3")), "/episodes/?guest=jd-long&utm_source=x");
	assert.equal(guestFilter("moe-kiss/", new URLSearchParams("utm_source=x")), "/about/?utm_source=x#hosts");
});

test("paths that name no guest go nowhere", () => {
	for (const p of ["", "/", "a%20b/", "constructor--x", "<script>", "-"]) assert.equal(guestFilter(p), null, p);
	assert.equal(guestFilter("constructor"), "/episodes/?guest=constructor");
});
