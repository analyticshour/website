import assert from "node:assert/strict";
import { test } from "node:test";
import { readStapeLinks } from "./stape-links.ts";

const csv = (...rows: string[]) => [",,", ",,", "Episode #,Due,Stape Link", ...rows].join("\r\n");

test("reads the rows with a link, below the tracker's empty first rows", () => {
	const { links, errors } = readStapeLinks(csv('299,"Jun 9, 2026",https://lnk.stape.io/A', "300,, https://lnk.stape.io/B ", "314,,"));
	assert.deepEqual([...links], [[299, "https://lnk.stape.io/A"], [300, "https://lnk.stape.io/B"]]);
	assert.deepEqual(errors, []);
});

test("lists every bad row", () => {
	const { errors } = readStapeLinks(csv("299,,TBD", "bonus,,https://lnk.stape.io/A", "300,,https://lnk.stape.io/A", "300,,https://lnk.stape.io/B"));
	assert.equal(errors.length, 3);
	assert.throws(() => readStapeLinks("Episode #,Due\n299,x"), /no column\(s\) Stape Link/);
});
