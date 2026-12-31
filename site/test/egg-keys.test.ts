import assert from "node:assert/strict";
import { test } from "node:test";
import { eggKeys } from "../src/utils/egg-keys.ts";

const press = (keys: ReturnType<typeof eggKeys>, text: string) =>
	[...text].map((k) => {
		const egg = keys.down(k);
		keys.up(k);
		return egg;
	});

test("P, I and E held together, in any order, and only while all three are down", () => {
	for (const order of ["pie", "eip", "IPE"]) {
		const keys = eggKeys();
		assert.deepEqual([...order].map((k) => keys.down(k)), [null, null, "pie"]);
		assert.equal(keys.pieHeld(), true);
		keys.up("i");
		assert.equal(keys.pieHeld(), false);
	}
});

test("typing the word pie sets nothing off", () => {
	assert.deepEqual(press(eggKeys(), "pie"), [null, null, null]);
});

test("rockflag, typed anywhere in a run of letters, and again", () => {
	const keys = eggKeys();
	assert.deepEqual(press(keys, "xrockflag").filter(Boolean), ["rockflag"]);
	assert.equal(press(keys, "ROCKFLAG").at(-1), "rockflag");
	assert.deepEqual(press(keys, "rock flag").filter(Boolean), ["rockflag"]);
	assert.deepEqual(press(keys, "rock a flag").filter(Boolean), []);
});

test("Shift and other named keys don't break the word; clear forgets everything", () => {
	const keys = eggKeys();
	press(keys, "rock");
	keys.down("Shift");
	assert.equal(press(keys, "Flag").at(-1), "rockflag");
	keys.down("p");
	keys.down("i");
	keys.clear();
	assert.equal(keys.down("e"), null);
});
