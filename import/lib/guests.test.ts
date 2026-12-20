// node --test import/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { byName, guestsByPost, loadCorrections } from "./guests.ts";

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
	assert.deepEqual(byPost.get("214-imp")?.map((g) => g.slug), ["julie-hoyer", "val-kroll"]);
	assert.ok(!byPost.has("301-z"));
	assert.equal(skipped.length, 1);
	assert.ok(!guests.has("stacy-goers") && !guests.has("julie-hoyer-and-val-kroll"));
	assert.equal(guests.get("val-kroll")?.label, "Val Kroll");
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
