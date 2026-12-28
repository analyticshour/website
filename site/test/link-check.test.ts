// The monthly link check (src/utils/link-check.ts), on the tables the installed
// emdash version makes from the seed and those its schema script makes, with
// the web and Slack answered by a stand-in fetch.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, beforeEach, test } from "node:test";
import { applySeed, ContentRepository } from "emdash";
import { runMigrations } from "emdash/db";
import { createDialect } from "emdash/db/sqlite";
import { Kysely } from "kysely";
import { answerLinks, archiveCopy, group, judge, LINK_CHECK_CRON, listLinks, lookAt, next, progress, runLinkCheck, slackText, undoAnswer, webAddress, type LinkCheckEnv } from "../src/utils/link-check.ts";

const dir = mkdtempSync(join(tmpdir(), "aph-link-check-"));
const file = join(dir, "test.db");
let db: DatabaseSync;

/** The parts of D1 the code uses. */
const d1 = {
	prepare(sql: string) {
		let params: any[] = [];
		const statement = {
			bind: (...p: any[]) => ((params = p), statement),
			run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...params).changes) } }),
			all: async () => ({ results: db.prepare(sql).all(...params) }),
			first: async () => db.prepare(sql).get(...params) ?? null,
		};
		return statement;
	},
	async batch(statements: { run: () => Promise<unknown> }[]) {
		const results = [];
		db.exec("BEGIN");
		try {
			for (const s of statements) results.push(await s.run());
			db.exec("COMMIT");
		} catch (e) {
			db.exec("ROLLBACK");
			throw e;
		}
		return results;
	},
};
const env = { DB: d1, STICKER_SLACK_WEBHOOK_URL: "https://slack.test/hook" } as unknown as LinkCheckEnv;

type Reply = { status?: number; title?: string; location?: string; body?: string; error?: string };
let web: Record<string, Reply>;
let asked: string[];
let slack: string[];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string, init?: RequestInit) => {
	const url = String(input);
	asked.push(url);
	if (url === "https://slack.test/hook") slack.push(JSON.parse(String(init?.body)).text);
	const key = Object.keys(web).find((k) => url === k || (k.endsWith("*") && url.startsWith(k.slice(0, -1))));
	const r = key ? web[key] : { title: "Link page" };
	if (r.error) throw Object.assign(new Error(r.error), { name: r.error });
	return new Response(r.body ?? `<html><head><title>${r.title ?? ""}</title></head></html>`, {
		status: r.status ?? 200,
		headers: { "content-type": "text/html", ...(r.location ? { location: r.location } : {}) },
	});
}) as typeof fetch;

const insert = (table: string, row: Record<string, string | number | null>) => {
	const full: Record<string, string | number | null> = { slug: row.id, status: "published", locale: "en", translation_group: row.id, ...row };
	db.prepare(`INSERT INTO ${table} (${Object.keys(full).join(", ")}) VALUES (${Object.keys(full).map(() => "?").join(", ")})`).run(...Object.values(full));
};
const link = (id: string, ep = "ep", more = {}) => {
	insert("ec_links", { id, label: `Link ${id}`, url: `https://${id}.example/page`, position: 1, ...more });
	const { id: rel } = db.prepare("SELECT id FROM _emdash_relations WHERE slug = 'links_episode'").get() as { id: string };
	db.prepare("INSERT INTO _emdash_content_references (id, relation_id, parent_group, child_group, sort_order) VALUES (?,?,?,?,0)").run(`r-${id}`, rel, id, ep);
};
const row = (id: string) => db.prepare("SELECT * FROM link_checks WHERE link_id = ?").get(id) as Record<string, any> | undefined;
const stored = (id: string) => db.prepare("SELECT url, last_status, archive_url, version FROM ec_links WHERE id = ?").get(id) as Record<string, any>;

/** Runs the cron every two minutes from `from`, for `hours`. */
async function run(from: string, hours: number) {
	for (let t = Date.parse(from); t < Date.parse(from) + hours * 3_600_000; t += 120_000) await runLinkCheck(env, new Date(t));
}
const DEAD = { status: 404 };
const COPY = { body: JSON.stringify([["timestamp", "original"], ["20200115000000", "https://gone.example/page"]]) };
const ARCHIVE = "https://web.archive.org/web/20200115000000/https://gone.example/page";

before(async () => {
	const emdash = new Kysely<any>({ dialect: createDialect({ url: `file:${file}` }) });
	await runMigrations(emdash);
	await applySeed(emdash, JSON.parse(readFileSync(new URL("../seed/seed.json", import.meta.url), "utf8")), { includeContent: false });
	await emdash.destroy();
	db = new DatabaseSync(file);
	const script = readFileSync(new URL("../../schema/2026-12-28-create-link-checks.sh", import.meta.url), "utf8");
	db.exec(script.match(/d1 "(CREATE TABLE[\s\S]*?;)"/)![1]);
});
after(() => {
	globalThis.fetch = realFetch;
	db?.close();
	rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
	for (const t of ["ec_links", "ec_episodes", "_emdash_content_references", "link_checks", "link_check_runs"]) db.exec(`DELETE FROM ${t}`);
	web = {};
	asked = [];
	slack = [];
	insert("ec_episodes", { id: "ep", title: "An episode", episode_number: 130, published_at: "2020-01-14T06:05:00.000Z" });
	insert("ec_episodes", { id: "future", title: "Not out", published_at: "2099-01-05T06:05:00.000Z" });
});

test("the cron in wrangler.jsonc is the one the Worker looks for, on production only", () => {
	const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
	assert.equal(config.split(`"${LINK_CHECK_CRON}"`).length - 1, 1);
	assert.ok(config.indexOf(LINK_CHECK_CRON) > config.indexOf('"production": {'));
});

test("only links the site shows as they are get checked", async () => {
	link("fine");
	link("not-out", "future");
	link("marked", "ep", { last_status: "dead" });
	link("draft", "ep", { status: "draft" });
	link("binned", "ep", { deleted_at: "2026-01-01T00:00:00.000Z" });
	link("ours", "ep", { url: "https://analyticshour.io/about/" });
	link("mail", "ep", { url: "mailto:a@example.com" });
	await run("2027-01-01T00:01:00Z", 2);
	assert.deepEqual(asked, ["https://fine.example/page"]);
	assert.equal(row("fine")!.state, "ok");
	assert.deepEqual(slack, [], "nothing open: no message");
	assert.deepEqual(await progress(env), { waiting: 0, started: true, finished: true });
	await run("2027-01-02T00:01:00Z", 2);
	assert.equal(asked.length, 1, "nothing more this month");
});

test("a problem is listed after a second look a day later, with one message for the month", async () => {
	link("gone");
	link("brief");
	link("wall");
	web = { "https://gone.example/page": DEAD, "https://brief.example/page": { status: 500 }, "https://wall.example/page": { status: 403 }, "https://web.archive.org/*": COPY, "https://cloudflare-dns.com/*": { body: '{"Status":0}' } };
	await run("2027-01-01T00:01:00Z", 23);
	assert.equal(row("gone")!.state, "suspect");
	assert.deepEqual(await listLinks(env, "open"), []);
	assert.deepEqual(slack, []);
	delete web["https://brief.example/page"];
	await run("2027-01-01T23:01:00Z", 6);
	assert.equal(row("brief")!.state, "ok");
	const open = await listLinks(env, "open");
	assert.deepEqual(open.map((l) => [l.link_id, l.problem, l.archive_url]).sort(), [["gone", "dead", ARCHIVE], ["wall", "refused", null]]);
	assert.deepEqual(slack, ["Link check: 1 link to review, and 1 link on sites that refuse automated checks. <https://analyticshour.io/link-check/|Open the list>"]);
	const { clear, other, refused } = group(open);
	assert.deepEqual([clear.length, other.length, refused[0][0]], [1, 0, "wall.example"]);
	assert.equal(stored("gone").last_status, null, "the job never changes a link");
});

test("what isn't answered carries over to the next month; what works again drops off", async () => {
	link("gone");
	link("back");
	web = { "https://gone.example/page": DEAD, "https://back.example/page": DEAD, "https://web.archive.org/*": COPY };
	await run("2027-01-01T00:01:00Z", 27);
	assert.equal((await listLinks(env, "open")).length, 2);
	delete web["https://back.example/page"];
	await run("2027-02-01T00:01:00Z", 3);
	assert.deepEqual((await listLinks(env, "open")).map((l) => l.link_id), ["gone"]);
	assert.equal(slack.length, 2);
	assert.match(slack[1], /: 1 link to review\./);
});

test("answers change the link and can be undone", async () => {
	for (const id of ["gone", "text", "address", "fine"]) link(id);
	web = { "https://web.archive.org/*": COPY };
	for (const id of ["gone", "text", "address", "fine"]) web[`https://${id}.example/page`] = DEAD;
	await run("2027-01-01T00:01:00Z", 27);
	assert.equal(await answerLinks(env, ["gone"], "archive"), 1);
	assert.equal(await answerLinks(env, ["text"], "text"), 1);
	assert.equal(await answerLinks(env, ["address"], "address"), 0, "no address given");
	assert.equal(await answerLinks(env, ["address"], "address", "https://new.example/"), 1);
	assert.equal(await answerLinks(env, ["fine"], "fine"), 1);
	assert.equal(await answerLinks(env, ["fine"], "text"), 0, "already answered");
	assert.deepEqual({ ...stored("gone") }, { url: "https://gone.example/page", last_status: "dead", archive_url: ARCHIVE, version: 2 });
	assert.deepEqual({ ...stored("text") }, { url: "https://text.example/page", last_status: "dead", archive_url: null, version: 2 });
	assert.deepEqual({ ...stored("address") }, { url: "https://new.example/", last_status: null, archive_url: null, version: 2 });
	assert.deepEqual({ ...stored("fine") }, { url: "https://fine.example/page", last_status: null, archive_url: null, version: 1 });
	assert.deepEqual(await listLinks(env, "open"), []);

	for (const id of ["gone", "address", "fine"]) assert.equal(await undoAnswer(env, id, new Date(Date.now() + 1000)), true, id);
	assert.deepEqual({ ...stored("gone") }, { url: "https://gone.example/page", last_status: null, archive_url: null, version: 3 });
	assert.equal(stored("address").url, "https://address.example/page");
	db.exec("UPDATE ec_links SET updated_at = 'edited', label = 'Edited' WHERE id = 'text'");
	assert.equal(await undoAnswer(env, "text"), false);
	assert.equal(stored("text").last_status, "dead");
	assert.deepEqual((await listLinks(env, "open")).map((l) => l.link_id).sort(), ["address", "fine", "gone"]);
});

test("two answers in the same instant: only the first counts", async () => {
	link("fine");
	web = { "https://fine.example/page": DEAD, "https://web.archive.org/*": COPY };
	await run("2027-01-01T00:01:00Z", 27);
	const now = new Date("2027-01-03T00:00:00Z");
	assert.equal(await answerLinks(env, ["fine"], "fine", null, now), 1);
	assert.equal(await answerLinks(env, ["fine"], "text", null, now), 0);
	assert.equal(stored("fine").last_status, null);
	assert.equal(stored("fine").version, 1);
});

test("publishing the link again in the admin keeps the answer, and an undo", async () => {
	link("gone");
	const publish = async () => {
		const emdash = new Kysely<any>({ dialect: createDialect({ url: `file:${file}` }) });
		try {
			await new ContentRepository(emdash).publish("links", "gone");
		} finally {
			await emdash.destroy();
		}
	};
	await publish();
	assert.ok((db.prepare("SELECT live_revision_id AS id FROM ec_links WHERE id = 'gone'").get() as any).id);
	web = { "https://gone.example/page": DEAD, "https://web.archive.org/*": COPY };
	await run("2027-01-01T00:01:00Z", 27);
	assert.equal(await answerLinks(env, ["gone"], "address", "https://new.example/"), 1);
	await publish();
	assert.equal(stored("gone").url, "https://new.example/");
	db.exec("UPDATE ec_links SET updated_at = (SELECT answered_at FROM link_checks WHERE link_id = 'gone') WHERE id = 'gone'");
	assert.equal(await undoAnswer(env, "gone", new Date(Date.now() + 1000)), true);
	await publish();
	assert.equal(stored("gone").url, "https://gone.example/page");
	assert.equal(await answerLinks(env, ["gone"], "archive"), 1);
	await publish();
	assert.equal(stored("gone").last_status, "dead");
	assert.equal(stored("gone").archive_url, ARCHIVE);
});

test("a problem that changed needs another look, and loses the old copy", async () => {
	link("wall");
	web = { "https://wall.example/page": { status: 403 }, "https://web.archive.org/*": COPY };
	await run("2027-01-01T00:01:00Z", 27);
	assert.equal(row("wall")!.state, "open");
	web["https://wall.example/page"] = DEAD;
	await run("2027-02-01T00:01:00Z", 3);
	assert.equal(row("wall")!.state, "suspect");
	await run("2027-02-02T00:01:00Z", 3);
	assert.deepEqual([row("wall")!.state, row("wall")!.problem, row("wall")!.archive_url], ["open", "dead", ARCHIVE]);

	// One that is broken differently every day still gets listed.
	const at = (day: number) => new Date(Date.UTC(2027, 2, day));
	let state: any = { state: "ok", problem: null, first_seen: null, archive_url: null };
	const seen = [];
	for (const day of [1, 2, 3, 4]) {
		state = next(state, { problem: day % 2 ? "down" : "dead", detail: "", finalUrl: null }, at(day));
		seen.push(state.state);
	}
	assert.deepEqual(seen, ["suspect", "suspect", "suspect", "open"]);
});

test("no check starts late in the month, and a failed start waits", async () => {
	link("fine");
	await run("2026-12-28T00:01:00Z", 1);
	assert.deepEqual(await progress(env), { waiting: 0, started: false, finished: false });
	const batch = d1.batch;
	let tries = 0;
	d1.batch = async () => {
		tries++;
		throw new Error("D1 is down");
	};
	await run("2027-01-01T00:01:00Z", 13);
	d1.batch = batch;
	assert.equal(tries, 3, "every six hours");
	await run("2027-01-01T18:01:00Z", 2);
	assert.equal((await progress(env)).finished, true);
});

test("a link edited since, or with unpublished changes, is left alone", async () => {
	link("gone");
	link("draft");
	web = { "https://gone.example/page": DEAD, "https://draft.example/page": DEAD, "https://web.archive.org/*": COPY };
	await run("2027-01-01T00:01:00Z", 27);
	db.exec("UPDATE ec_links SET url = 'https://fixed.example/' WHERE id = 'gone'");
	db.exec("PRAGMA foreign_keys = OFF; UPDATE ec_links SET draft_revision_id = 'rev' WHERE id = 'draft'");
	assert.deepEqual((await listLinks(env, "open")).map((l) => [l.link_id, l.pending]), [["draft", 1]]);
	assert.equal(await answerLinks(env, ["gone", "draft"], "archive"), 0);
	await run("2027-02-01T00:01:00Z", 2);
	assert.equal(row("gone")!.state, "ok", "checked afresh under its new address");
});

test("“it's fine” lasts a year", async () => {
	link("wall");
	web = { "https://wall.example/page": { status: 403 } };
	await run("2027-01-01T00:01:00Z", 27);
	await answerLinks(env, ["wall"], "fine", null, new Date("2027-01-03T00:00:00Z"));
	const before = asked.length;
	await run("2027-02-01T00:01:00Z", 2);
	assert.equal(asked.length, before);
	assert.deepEqual(await listLinks(env, "answered"), [], "last month's answers aren't listed");
	await run("2028-02-01T00:01:00Z", 2);
	assert.equal(row("wall")!.state, "suspect");
});

test("a run that was stopped halfway is made up for, and Slack is tried again", async () => {
	link("gone");
	web = { "https://gone.example/page": DEAD, "https://web.archive.org/*": { status: 503 }, "https://slack.test/hook": { status: 500 } };
	await run("2027-01-01T00:01:00Z", 1.1);
	db.exec("UPDATE link_checks SET tries = 4, due_at = '2027-01-01T02:00:00.000Z'");
	await run("2027-01-01T02:01:00Z", 1);
	assert.equal(row("gone")!.detail, "the check never finished");
	assert.equal(row("gone")!.state, "suspect");
	await run("2027-01-02T02:01:00Z", 32);
	assert.equal(row("gone")!.archive_url, null, "the Archive never answered");
	assert.equal((await listLinks(env, "open")).length, 1);
	assert.ok(slack.length >= 2 && slack.length <= 9, `once an hour, not every run (${slack.length})`);
	web["https://slack.test/hook"] = {};
	await run("2027-01-03T10:01:00Z", 3);
	const sent = slack.length;
	await run("2027-01-03T13:01:00Z", 5);
	assert.equal(slack.length, sent);
});

test("judging a page that answered", () => {
	const problem = (start: string, end: string, title: string, label: string) => judge(start, end, title, label).problem;
	assert.equal(problem("http://a.com/x", "https://www.a.com/x/", "Anything", "My label"), null);
	assert.equal(problem("https://a.com/x", "https://a.com/", "A", "My label"), "moved");
	assert.equal(problem("https://blog.a.com/x", "https://b.com/x", "Great Article", "The great article"), null, "moved house, same page");
	assert.equal(problem("https://a.com/x", "https://b.com/", "Something", "The great article"), "moved");
	assert.equal(problem("https://bit.ly/x", "https://b.com/", "Something", "The great article"), null);
	assert.equal(problem("https://a.com/x", "https://a.com/x", "Slot Gacor 777", "The great article"), "hijacked");
	assert.equal(problem("https://a.com/x", "https://a.com/x", "Molly's Game: poker", "Molly's Game"), null);
	assert.equal(problem("https://a.com/x", "https://a.com/x", "Page not found | A", "The great article"), "dead");
	assert.equal(problem("https://a.com/x", "https://a.com/x", "Just a moment...", "The great article"), "refused");
	assert.equal(problem("https://a.com/x", "https://a.com/x", "404 - Page not found", "Tim's home page"), "dead");
	assert.equal(problem("https://moz.com/x", "https://moz.com/x", "Page Not Found - Moz", "Moz Keyword Explorer"), "dead");
	assert.equal(problem("https://a.com/x", "https://a.com/x", "404 Not Found: a history of the error", "A history of 404"), null);
	assert.equal(problem("https://a.com/x", "https://a.com/x", "Slot gacor with best odds", "Working with data"), "hijacked");
	assert.equal(problem("https://dbt.com/x", "https://getdbt.com/", "dbt", "dbt"), null);
	assert.equal(problem("https://doi.org/10.1/x", "https://b.com/x", "Something", "The great article"), null);
	assert.equal(problem("https://a.com/x", "https://b.com/x.pdf", "", "The great article"), null);
	assert.equal(problem("https://a.com/index.html", "https://a.com/", "A", "My label"), null);
	assert.equal(problem("https://a.com/x", "https://a.com/login?next=x", "Log in", "The great article"), "refused");
});

test("looking at a link", async () => {
	web = {
		"https://old.example/": { status: 301, location: "/new" },
		"https://old.example/new": { title: "A &amp; B" },
		"https://loop.example/": { status: 302, location: "https://loop.example/" },
		"https://nodomain.example/": { status: 530 },
		"https://slow.example/": { error: "TimeoutError" },
		"https://cloudflare-dns.com/dns-query?name=nodomain.example*": { body: '{"Status":3}' },
		"https://cloudflare-dns.com/dns-query?name=slow.example*": { body: '{"Status":0}' },
		"https://www.youtube.com/oembed*": DEAD,
	};
	assert.deepEqual(await lookAt("https://old.example/", "x"), { problem: null, detail: "", finalUrl: "https://old.example/new" });
	assert.equal((await lookAt("https://loop.example/", "x")).problem, "refused");
	assert.equal((await lookAt("https://nodomain.example/", "x")).problem, "dead");
	assert.equal((await lookAt("https://slow.example/", "x")).problem, "down");
	assert.equal((await lookAt("https://www.youtube.com/watch?v=abc", "x")).problem, "dead");
	assert.ok(asked.length < 40, "well under the Free plan's 50 requests a run");
});

test("an archived copy of a page that changed hands is from the episode's time", async () => {
	web = { "https://web.archive.org/*": { body: JSON.stringify([["timestamp", "original"], ["20230101000000", "https://a.example/"]]) } };
	assert.equal(await archiveCopy("https://a.example/", "2020-01-14T06:05:00Z", "hijacked"), null);
	assert.equal(await archiveCopy("https://a.example/", "2020-01-14T06:05:00Z", "dead"), "https://web.archive.org/web/20230101000000/https://a.example/");
});

test("addresses and the message", () => {
	assert.equal(webAddress(" https://a.com/x "), "https://a.com/x");
	for (const bad of ["", "a.com", "javascript:alert(1)", "https://localhost/"]) assert.equal(webAddress(bad), null, bad);
	assert.match(slackText(0, 3), /^Link check: 3 links on sites that refuse automated checks\. </);
});
