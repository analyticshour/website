// node --test import/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { withoutKeys } from "./pt-keys.ts";

const body = (id: string, href = "https://a.example/", linked = 0) => [
	{
		_type: "block", _key: `key-1-${id}`, style: "normal",
		markDefs: [{ _type: "link", _key: `key-2-${id}`, href }, { _type: "link", _key: `key-3-${id}`, href: "https://b.example/" }],
		children: [0, 1].map((i) => ({ _type: "span", _key: `key-${4 + i}-${id}`, text: `word ${i}`, marks: i === linked ? ["strong", `key-2-${id}`] : [] })),
	},
];
const same = (a: unknown, b: unknown) => JSON.stringify(withoutKeys(a)) === JSON.stringify(withoutKeys(b));

test("only random keys differ: equal", () => assert.ok(same(body("abcde"), body("zyxwv"))));
test("another link target: different", () => assert.ok(!same(body("abcde"), body("zyxwv", "https://c.example/"))));
test("the link on other words: different", () => assert.ok(!same(body("abcde"), body("zyxwv", undefined, 1))));
test("the link of a word swapped for another: different", () => {
	const b = body("zyxwv");
	b[0].children[0].marks = ["strong", "key-3-zyxwv"];
	assert.ok(!same(body("abcde"), b));
});
test("the input isn't changed", () => {
	const b = body("abcde");
	withoutKeys(b);
	assert.deepEqual(b, body("abcde"));
});
