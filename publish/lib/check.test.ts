// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { completeness, type Facts } from "./check.ts";

const complete: Facts = {
	title: "Title",
	episodeNumber: 314,
	bonus: false,
	audioUrl: "https://traffic.libsyn.com/x.mp3",
	audio: { ok: true, detail: "HTTP 200, audio/mpeg" },
	featuredImage: true,
	photoCreditText: "Photo by X on Unsplash",
	seoDescription: "Short.",
	showNotesText: "Notes",
	transcriptText: "00:00:00.00 | Tim: Hi",
	releaseAt: "2027-01-05T06:05:00.000Z",
	publishedAt: null,
	now: Date.parse("2027-01-01T00:00:00Z"),
	sponsorsListed: true,
	sponsors: [{ slug: "stape", found: true, published: true, covers: true }],
	links: [{ slug: "314-x--link-1", id: "a", episodeSet: true, published: true }],
	lastCallLinksWithoutEpisode: [],
	lastCalls: [{ giver: "tim-wilson", episodeSet: true, published: true }],
	sponsorLinks: [{ sponsor: "stape", episodeSet: true, published: true }],
	stale: [],
};
const failed = (f: Partial<Facts>) => completeness({ ...complete, ...f }).filter((r) => !r.ok).map((r) => r.name);

test("everything there: all pass", () => {
	assert.deepEqual(failed({}), []);
	assert.deepEqual(failed({ sponsors: [], sponsorLinks: [] }), []); // [] = no sponsors, on purpose
});

test("each missing piece fails its own check", () => {
	assert.deepEqual(failed({ audio: { ok: false, detail: "HTTP 404" } }), ["audio URL"]);
	assert.deepEqual(failed({ featuredImage: false, photoCreditText: " " }), ["featured image", "photo credit"]);
	assert.deepEqual(failed({ seoDescription: "x".repeat(160) }), ["SEO description"]);
	assert.deepEqual(failed({ seoDescription: "x".repeat(159) }), []);
	assert.deepEqual(failed({ showNotesText: "", transcriptText: "" }), ["show notes", "transcript"]);
	assert.deepEqual(failed({ releaseAt: "2026-12-01T06:05:00.000Z" }), ["publish date"]);
	assert.deepEqual(failed({ sponsorsListed: false }), ["sponsors"]);
	assert.deepEqual(failed({ sponsors: [{ slug: "stape", found: true, published: true, covers: false }] }), ["sponsors"]);
	assert.deepEqual(failed({ episodeNumber: null }), ["number"]);
	assert.deepEqual(failed({ stale: ["314-x--link-9"] }), ["no leftovers"]);
});

test("#192: a link, or a Last Call link, without its Episode fails", () => {
	assert.deepEqual(failed({ links: [{ slug: "l", id: "a", episodeSet: false, published: true }] }), ["links' Episode"]);
	assert.deepEqual(failed({ lastCallLinksWithoutEpisode: ["admin-made-link"] }), ["links' Episode"]);
	assert.deepEqual(failed({ lastCalls: [{ giver: "tim", episodeSet: false, published: true }] }), ["links' Episode"]);
});

test("a bonus episode needs no number; a live one needs no future date", () => {
	assert.deepEqual(failed({ bonus: true, episodeNumber: null }), []);
	assert.deepEqual(failed({ publishedAt: "2026-12-01T06:05:00.000Z", releaseAt: "2026-12-01T06:05:00.000Z" }), []);
});
