// No script may switch site search off (docs/decisions/0003-site-search.md).
//
// On Dec 16 a schema script unticked Search for episodes on production, and
// /search/ stopped. Only an admin can switch it on again: our tokens can't.
// Run by `npm run build`, so a script that would do it can't be merged.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { readSearchPage } from "../scripts/check-search.ts";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
/** Has already run everywhere, and is recorded as applied: it can't run again. */
const ALREADY_RUN = "2026-12-15-episodes-searchable-fields.sh";

/** The code without its comments, which may well mention these calls. */
const code = (text: string) => text.replace(/^\s*(#|\/\/|\*|\/\*).*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const OFF: [RegExp, string][] = [
	[/(?:["'`]PUT["'`]|-X\s*PUT|updateCollection)[\s\S]{0,400}?\bsupports\b/, "changes the features (supports) of an existing collection"],
	[/["']?searchable["']?\s*:\s*(false|0)/, "makes a field not searchable"],
	[/search\/(enable|rebuild)/, "calls EmDash's search switch"],
	[/(?:["'`]DELETE["'`]|-X\s*DELETE)[^\n]*schema\/collections\/(episodes|pages)\b/, "deletes a field of episodes or pages"],
	[/_emdash_fts_|search_config/, "touches the search index"],
];
const problems = (text: string) => OFF.filter(([re]) => re.test(code(text))).map(([, what]) => what);

test("no schema script or import switches search off", () => {
	const scripts = readdirSync(new URL("schema/", root)).filter((f) => f.endsWith(".sh")).map((f) => `schema/${f}`);
	const imports = ["import/", "import/lib/"].flatMap((d) => readdirSync(new URL(d, root)).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => d + f));
	assert.ok(scripts.length > 10 && imports.length > 10);
	for (const path of [...scripts, ...imports]) {
		if (path.endsWith(ALREADY_RUN)) continue;
		assert.deepEqual(problems(read(path)), [], `${path} could switch site search off. If it must do this, it needs an admin straight after: see docs/decisions/0003-site-search.md`);
	}
});

test("the check recognises the script that did it", () => {
	assert.deepEqual(problems(read(`schema/${ALREADY_RUN}`)), ["changes the features (supports) of an existing collection"]);
});

test("a new site starts with search on", () => {
	const { collections } = JSON.parse(read("site/seed/seed.json"));
	for (const [slug, fields] of Object.entries({ episodes: ["title", "show_notes", "transcript"], pages: ["title", "content"] })) {
		const c = collections.find((x: { slug: string }) => x.slug === slug);
		assert.ok(c.supports.includes("search"), `${slug}: search`);
		for (const f of fields) assert.equal(c.fields.find((x: { slug: string }) => x.slug === f).searchable, true, `${slug}.${f}`);
	}
});

test("check-search reads the search page", () => {
	const page = (path: string) => `<header><a href="/2026/12/08/312-x/">x</a></header><main id="main"><a href="${path}">y</a></main>`;
	assert.equal(readSearchPage(200, page("/2016/01/19/028-attribution/")).state, "works");
	assert.equal(readSearchPage(200, page("/2016/05/10/036-attribution-revisited/")).state, "wrong");
	assert.equal(readSearchPage(200, "<main>No episodes found</main>").state, "wrong");
	assert.equal(readSearchPage(503, "").state, "off");
	assert.equal(readSearchPage(302, "").state, "unknown");
});
