import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TAG_TOPICS, tagEpisodes } from "../src/utils/old-tags.ts";

const { topics, by_tag } = JSON.parse(readFileSync(new URL("../../import/data/topics.json", import.meta.url), "utf8")) as {
	topics: { slug: string; name: string }[];
	by_tag: Record<string, string[]>;
};

test("every old tag goes to the topic it became", () => {
	const topicSlug = (name: string) => topics.find((t) => t.name === name)?.slug;
	// WordPress's slug for a tag's name.
	const slug = (tag: string) => tag.toLowerCase().replace(/[^a-z0-9]+/g, "-");
	const expected = Object.entries(by_tag).flatMap(([tag, names]) => (names.length ? [[slug(tag), topicSlug(names[0])]] : []));
	assert.deepEqual({ ...TAG_TOPICS }, Object.fromEntries(expected));
});

test("old tag addresses", () => {
	assert.equal(tagEpisodes("ai/"), "/episodes/?topic=ai");
	assert.equal(tagEpisodes("reporting/page/2/"), "/episodes/?topic=storytelling-and-visualization");
	// Tags that became no topic, or never existed.
	for (const p of ["analysis/", "digital-analytics/", "nope", "constructor", ""]) assert.equal(tagEpisodes(p), "/episodes/", p);
	assert.equal(tagEpisodes("ai/", new URLSearchParams("utm_source=x&topic=y")), "/episodes/?topic=ai&utm_source=x");
	assert.equal(tagEpisodes("analysis/", new URLSearchParams("utm_source=x")), "/episodes/?utm_source=x");
});
