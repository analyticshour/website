// Preview in the admin opens a draft or scheduled episode (src/utils/episode-path.ts);
// without a preview, nothing but a public episode's own address does.
// docs/decisions/0004-public-yet.md: a hidden episode's page is a 404, except to an
// editor previewing it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { episodeUrl, parseEpisodePath, showsAtPath, shownDate } from "../src/utils/episode-path.ts";
import type { EpisodeData } from "../src/utils/episodes.ts";

// What EmDash 1.7.1's Preview button opens: the urlPattern filled without a date,
// "/{year}/{month}/{day}/<slug>", which reaches the site encoded.
const previewLink = (slug: string) => new URL(`/{year}/{month}/{day}/${encodeURIComponent(slug)}?_preview=t`, "https://example.test").pathname;

const scheduled: EpisodeData = {
	id: "01SCHED",
	slug: "the-next-one",
	status: "scheduled",
	title: "The Next One",
	publishedAt: null,
	scheduledAt: new Date("2027-01-05T06:05:00.000Z"),
};
const out: EpisodeData = { id: "01OUT", slug: "out-now", status: "published", title: "Out Now", publishedAt: new Date("2026-12-08T06:05:00.000Z") };
const imported: EpisodeData = {
	id: "01OLD",
	slug: "old-one",
	status: "draft",
	title: "Old One",
	legacy_path: "/2016/12/20/old-one/",
	publishedAt: new Date("2016-12-20T06:05:00.000Z"),
};

/**
 * findEpisodeByPath's decision once getEpisode has looked up the slug. The
 * `isPreview` getEpisode passes on is EmDash's (checked against its source below):
 * - a valid token for this episode, or edit mode: true;
 * - a token for another episode: false for a published one; an unpublished one
 *   isn't returned at all (getEpisode gives nothing, so: 404).
 */
const opens = (pathname: string, ep: EpisodeData, isPreview: boolean) => {
	const path = parseEpisodePath(pathname);
	return !!path && showsAtPath(path, ep, isPreview);
};

test("the admin's Preview link is an encoded {year} path without a trailing slash", () => {
	assert.equal(previewLink("the-next-one"), "/%7Byear%7D/%7Bmonth%7D/%7Bday%7D/the-next-one");
	assert.deepEqual(parseEpisodePath(previewLink("the-next-one")), { dated: null, slug: "the-next-one" });
	assert.deepEqual(parseEpisodePath("/2026/12/08/out-now"), { dated: "/2026/12/08/out-now/", slug: "out-now" });
	assert.deepEqual(parseEpisodePath("/2026/12/08/caf%C3%A9/"), { dated: "/2026/12/08/caf%C3%A9/", slug: "café" });
	for (const bad of ["/2026/12/08/", "/2026/12/08/a/b/", "/a/b/c", "/2026/12/08/%E0%A4%A/"]) assert.equal(parseEpisodePath(bad), null, bad);
});

test("an encoded {year} path opens a scheduled episode on a preview", () => {
	assert.equal(opens(previewLink("the-next-one"), scheduled, true), true);
	// Any date segments, digits included.
	assert.equal(opens("/2027/01/05/the-next-one/", scheduled, true), true);
	assert.equal(opens("/1999/99/99/the-next-one", scheduled, true), true);
});

test("the same path without a preview is a 404", () => {
	assert.equal(opens(previewLink("the-next-one"), scheduled, false), false);
	assert.equal(opens(previewLink("out-now"), out, false), false, "a {year} path never opens a public episode either");
	assert.equal(opens("/2026/12/09/out-now/", out, false), false, "wrong date");
	assert.equal(opens("/2026/12/08/01OUT/", out, false), false, "an id is not a slug");
	// A public episode at its own address, as before.
	assert.equal(opens("/2026/12/08/out-now/", out, false), true);
	assert.equal(opens("/2026/12/08/out-now", out, false), true);
	assert.equal(episodeUrl(out), "/2026/12/08/out-now/");
});

test("an imported episode (legacy_path) opens on a preview, by its slug", () => {
	assert.equal(opens(previewLink("old-one"), imported, true), true);
	// Without one, only its legacy_path finds it (findEpisodeByPath's first step), never its slug.
	assert.equal(opens(previewLink("old-one"), imported, false), false);
	assert.equal(opens("/2016/12/20/old-one/", { ...imported, status: "published" }, false), false);
});

test("edit mode counts as a preview: editors only", () => {
	// EmDash gives isPreview: true for every entry in edit mode (serveDrafts = isPreviewMode || isEditMode),
	// and edit mode needs a signed-in editor.
	assert.equal(opens(previewLink("the-next-one"), scheduled, true), true);
	assert.equal(opens(previewLink("old-one"), imported, true), true);
});

test("a token for another episode doesn't open this one", () => {
	// A published episode comes back with isPreview: false, so only its own address opens it.
	assert.equal(opens(previewLink("out-now"), out, false), false);
	assert.equal(opens("/2026/12/08/out-now/", out, false), true);
	// The entry found must be the one the slug names (EmDash looks up by slug or id).
	assert.equal(opens(previewLink("out-now"), scheduled, true), false);
	assert.equal(opens(previewLink("01SCHED"), scheduled, true), true, "Preview of an episode without a slug uses its id");
});

test("a preview shows the date it is due, for the page and the sponsors", () => {
	const now = new Date("2026-12-18T12:00:00.000Z");
	assert.deepEqual(shownDate(scheduled, true, now), { date: scheduled.scheduledAt, scheduled: true });
	assert.deepEqual(shownDate(scheduled, false, now), { date: null, scheduled: false });
	assert.deepEqual(shownDate(out, true, now), { date: out.publishedAt, scheduled: false });
	assert.deepEqual(shownDate(out, false, now), { date: out.publishedAt, scheduled: false });
	const future = { ...out, publishedAt: new Date("2027-01-05T06:05:00.000Z") };
	assert.deepEqual(shownDate(future, true, now), { date: future.publishedAt, scheduled: true });
	// Unpublished, then scheduled: it goes live under its old publish date (0004), so that one shows.
	assert.deepEqual(shownDate({ ...scheduled, publishedAt: out.publishedAt }, true, now), { date: out.publishedAt, scheduled: false });
});

// What the tests above take from EmDash 1.7.1. Recheck at upgrades: if one of these fails,
// EmDash changed how Preview or isPreview works.
test("EmDash still behaves as these tests assume", () => {
	const src = (f: string) => readFileSync(new URL(`../node_modules/emdash/src/${f}`, import.meta.url), "utf8");
	const previewUrl = src("astro/routes/api/content/[collection]/[id]/preview-url.ts");
	const call = previewUrl.slice(previewUrl.indexOf("interpolateUrlPattern({"), previewUrl.indexOf("})", previewUrl.indexOf("interpolateUrlPattern({")));
	assert.ok(call, "preview-url fills the urlPattern");
	// The upstream bug this works around: no date (it should pass published_at ?? scheduled_at).
	// Once EmDash passes one, the Preview link has real digits; this code keeps working.
	assert.doesNotMatch(call, /\bdate\b/, "EmDash now passes a date to the Preview link: the {year} workaround may be unneeded");
	assert.match(src("i18n/resolve.ts"), /Publish date used for date tokens; tokens stay literal when absent/);

	const query = src("query.ts");
	assert.match(query, /const serveDrafts = isPreviewMode \|\| isEditMode;/);
	const other = query.slice(query.indexOf("if (isPreviewMode && !isEditMode) {"));
	assert.match(other, /^if \(isPreviewMode && !isEditMode\) \{\s+const dbId = entryDatabaseId\(baseEntry\);\s+if \(preview\.id !== dbId && preview\.id !== id\) \{[^]*?if \(isVisible\(baseEntry\)\) \{\s+return successResult\(wrapEntry\(baseEntry\), \{\s+isPreview: false,[^]*?continue;/);
});
