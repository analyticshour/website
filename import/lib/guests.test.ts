// node --test import/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { byName, guestsByPost, isHostName, loadCorrections } from "./guests.ts";

const c = loadCorrections();

test("plain guests pass through, in last-name order, one term per slug", () => {
	const { byPost, guests } = guestsByPost(
		[
			{ post: "100-x", slug: "simo-ahava", label: "Simo Ahava" },
			{ post: "100-x", slug: "dr-rebecca-goldin", label: "Dr. Rebecca Goldin" },
			{ post: "101-y", slug: "simo-ahava", label: "Simo Ahava" },
		],
		c,
	);
	assert.deepEqual(byPost.get("100-x")?.map((g) => g.slug), ["simo-ahava", "dr-rebecca-goldin"]);
	assert.deepEqual(byPost.get("101-y"), [{ slug: "simo-ahava", label: "Simo Ahava" }]);
	assert.equal(guests.size, 2);
});

test("corrections: skip, rename and split", () => {
	const { byPost, guests, skipped } = guestsByPost(
		[
			{ post: "109-rad", slug: "stacy-goers", label: "Stacy Goers" },
			{ post: "214-imp", slug: "julie-hoyer-and-val-kroll", label: "Julie Hoyer and Val Kroll" },
			{ post: "300-z", slug: "val-kroll", label: "Val Kroll" },
			{ post: "301-z", slug: "career-development", label: "Career Development" },
		],
		c,
	);
	assert.deepEqual(byPost.get("109-rad"), [{ slug: "stacey-goers", label: "Stacey Goers" }]);
	assert.ok(!byPost.has("301-z"));
	assert.equal(skipped.length, 1);
	assert.ok(!guests.has("stacy-goers") && !guests.has("julie-hoyer-and-val-kroll"));
});

test("hosts are never guests, pre-host episodes included (Tim, Dec 20)", () => {
	const { byPost, guests, hostsLeftOut } = guestsByPost(
		[
			{ post: "051-moe", slug: "moe-kiss", label: "Moe Kiss" },
			{ post: "136-cro", slug: "michele-kiss", label: "Michele Kiss" },
			{ post: "136-cro", slug: "val-kroll", label: "Val Kroll" },
			{ post: "200-jim", slug: "jim-cain", label: "Jim Cain" },
			{ post: "214-imp", slug: "julie-hoyer-and-val-kroll", label: "Julie Hoyer and Val Kroll" },
		],
		c,
	);
	assert.deepEqual(byPost.get("136-cro"), [{ slug: "michele-kiss", label: "Michele Kiss" }]);
	assert.ok(!byPost.has("051-moe") && !byPost.has("200-jim") && !byPost.has("214-imp"));
	assert.deepEqual([...guests.keys()], ["michele-kiss"]);
	assert.equal(hostsLeftOut, 5);
	assert.ok(isHostName("Valerie  Kroll", c.hosts) && isHostName("moe kiss", c.hosts));
	assert.ok(!isHostName("Michele Kiss", c.hosts));
});

test("one slug with two names stops the run", () => {
	assert.throws(() =>
		guestsByPost(
			[
				{ post: "a", slug: "jane-doe", label: "Jane Doe" },
				{ post: "b", slug: "jane-doe", label: "Jane Q. Doe" },
			],
			c,
		),
	);
});

test("byName sorts on the last word", () => {
	const names = ["Simo Ahava", "Dr. Rebecca Goldin", "G. Elliott Morris", "Barr Moses"].map((label) => ({ label }));
	assert.deepEqual(names.sort(byName).map((n) => n.label), ["Simo Ahava", "Dr. Rebecca Goldin", "G. Elliott Morris", "Barr Moses"]);
});
