// No script may switch site search off (docs/decisions/0003-site-search.md).
//
// The promote on Dec 16 ran a schema script that unticks Search for episodes.
// It was meant to (the box was ticked on production with no index behind it),
// but only an admin can tick it again: our tokens can't. Run by every build and
// by `npm run deploy:production` before it runs any schema script.
//
// It reads the scripts as text, so it errs on the side of stopping. A script
// stopped for nothing goes in REVIEWED with the reason.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { afterRun, findsPrivacyPage, readSearchPage, type SearchState } from "../scripts/check-search.ts";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const UNTICKS_SEARCH = "schema/2026-12-15-episodes-searchable-fields.sh";
/** Files with a pattern below that were read by a person, and why each is fine. */
const REVIEWED: Record<string, string> = {
	[UNTICKS_SEARCH]: "unticks Search on its first run, on purpose; recorded on production, so it can't run there again; a rerun elsewhere changes nothing",
	"schema/2026-12-12-create-hosts.sh": "its one PUT sets titleField on hosts; supports only in the POST that creates it",
	"schema/2026-12-12-create-links-and-last-calls.sh": "its one PUT sets titleField on links and last_calls; supports only in the POST that creates them",
	"schema/2026-12-16-create-sponsors.sh": "its one PUT sets titleField on sponsors; supports only in the POST that creates it",
	"schema/2026-12-29-create-reviews.sh": "its one PUT sets titleField on reviews; supports only in the POST that creates it",
	"schema/2026-12-17-remove-posts-legacy-path.sh": "removes posts.legacy_path only: posts are not searched, and the field is unused (#53)",
	"schema/2026-12-17-photo-credit-rich-text.sh": "removes and re-adds episodes.photo_credit only, which is not searchable (the script stops if it is); EmDash touches search state on a field delete only for a searchable field",
};

/** The code without its comments, which may well mention these calls. */
const code = (text: string) => text.replace(/^\s*(#|\/\/|\*|\/\*).*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const CHECKS: [string, (text: string) => boolean][] = [
	["changes a collection, in a file that also sets features (supports)", (t) => /\bPUT\b|updateCollection/.test(t) && /["']?\bsupports\b["']?\s*[:=,}]/.test(t)],
	["makes a field not searchable", (t) => /["']?searchable["']?\s*[:=]\s*(false|0)/.test(t)],
	["deletes something other than content", (t) => t.split("\n").some((line) => /["'`]DELETE["'`]|-X\s*DELETE/.test(line) && !/\/content\//.test(line))],
	["deletes a field or a collection", (t) => /remove-field|schema\s+delete|deleteField|deleteCollection/.test(t)],
	["writes EmDash's own tables", (t) => /\b(UPDATE|DELETE\s+FROM|INTO|DROP\s+(TABLE|TRIGGER)(\s+IF\s+EXISTS)?|ALTER\s+TABLE)\s+["`]?_emdash_/i.test(t)],
	["touches the search switch or index", (t) => /search\/(enable|rebuild)|_emdash_fts_|search_config/.test(t)],
];
const problems = (text: string) => CHECKS.filter(([, found]) => found(code(text))).map(([what]) => what);

test("no schema script or import could switch search off", () => {
	const scripts = readdirSync(new URL("schema/", root)).filter((f) => f.endsWith(".sh")).map((f) => `schema/${f}`);
	const imports = ["import/", "import/lib/"].flatMap((d) => readdirSync(new URL(d, root)).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).map((f) => d + f));
	assert.ok(scripts.length > 10 && imports.length > 10);
	const found = [...scripts, ...imports].filter((path) => !(path in REVIEWED)).flatMap((path) => problems(read(path)).map((what) => `${path}: ${what}`));
	assert.deepEqual(found, [], "Could switch site search off. If it does, an admin must tick it again straight after (docs/decisions/0003-site-search.md). If it can't, add it to REVIEWED with the reason");
	for (const path of Object.keys(REVIEWED)) assert.ok(problems(read(path)).length, `${path} no longer needs to be in REVIEWED`);
});

test("the ways to switch search off are recognised", () => {
	assert.ok(problems(read(UNTICKS_SEARCH)).length);
	for (const bad of [
		'await call("PUT", PATH, { supports: ["drafts"] });',
		'const body = { supports: before.supports.filter((s) => s !== "search") };\n\nawait call("PUT", PATH, body);',
		'await client.updateCollection("episodes", { supports });',
		'await call("PUT", `${PATH}/fields/title`, { searchable: false });',
		'await call("DELETE", `${PATH}/fields/title`);',
		'await call("DELETE", `/schema/collections/${COLLECTION}`);',
		"em schema remove-field episodes transcript",
		"em schema delete episodes",
		'await client.deleteField("episodes", "transcript");',
		"UPDATE _emdash_collections SET supports = '[]' WHERE slug = 'episodes'",
		"UPDATE _emdash_fields SET searchable = 0",
		"DROP TABLE IF EXISTS _emdash_fts_episodes",
		'await call("POST", "/search/enable", { collection: "episodes", enabled: false });',
	]) assert.ok(problems(bad).length, bad);
	for (const fine of [
		'await client.request("DELETE", `/content/${LINKS}/${id}`);',
		'await call("PUT", `/schema/collections/${c.slug}`, { titleField: "name" });',
		'await call("POST", "/schema/collections", { slug: "guests", supports: ["drafts"] });',
		'# PUT /_emdash/api/schema/collections/episodes {supports}',
	]) assert.deepEqual(problems(fine), [], fine);
});

test("after an import, only a search that was already off is let through", () => {
	const s = (state: SearchState["state"]): SearchState => ({ state, detail: "" });
	for (const before of ["works", "off", "wrong", "unknown"] as const) {
		assert.equal(afterRun(s(before), s("works")).fail, false);
		assert.equal(afterRun(s(before), s("unknown")).fail, true);
		for (const now of ["off", "wrong"] as const) assert.equal(afterRun(s(before), s(now)).fail, before === "works" || before === "unknown");
	}
	const pages = afterRun(s("works"), { ...s("wrong"), help: "look at Pages" }).text;
	assert.ok(pages.includes("look at Pages") && !pages.includes("Episodes"), "a page failure must not advise touching the episode index");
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
	assert.equal(findsPrivacyPage('<main><a href="/privacy-policy/">Privacy Policy</a></main><footer></footer>'), true);
	assert.equal(findsPrivacyPage('<main>Nothing</main><footer><a href="/privacy-policy/">Privacy policy</a></footer>'), false);
});
