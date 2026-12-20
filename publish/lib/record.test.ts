// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { decide, hash, recordKey } from "./record.ts";

test("hash ignores key order", () => {
	assert.equal(hash({ a: 1, b: [1, { c: 2, d: 3 }] }), hash({ b: [1, { d: 3, c: 2 }], a: 1 }));
	assert.notEqual(hash("a"), hash("b"));
});

test("decide: the admin's edits win unless the bundle changed too", () => {
	const [w, x, y] = ["written", "new", "admin"];
	assert.equal(decide(undefined, x, "", true), "write"); // first run, empty field
	assert.equal(decide(undefined, x, y, false), "conflict"); // first run, field already holds something else
	assert.equal(decide(w, x, x, false), "unchanged");
	assert.equal(decide(w, x, w, false), "write"); // bundle changed, site untouched
	assert.equal(decide(w, w, y, false), "kept"); // admin edit, bundle unchanged
	assert.equal(decide(w, x, y, false), "conflict"); // both changed
});

test("record keys", () => {
	assert.equal(recordKey(314, "314-x"), "episode-314");
	assert.equal(recordKey(null, "bonus-x"), "bonus-bonus-x");
});
