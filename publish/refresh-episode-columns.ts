// Refreshes the episode columns in the admin's Links and Last Calls lists (#111;
// decision 0002, fourth exception).
//
//   node publish/refresh-episode-columns.ts --site production --dry-run
//   node publish/refresh-episode-columns.ts --site production
//   node publish/refresh-episode-columns.ts --site staging|local [--dry-run]
//
// Compares every link and Last Call outside the trash with its episode and its
// attached links (lib/episode-columns.ts), and writes the copied fields that
// differ: episode_label, episode_date and, on Last Calls, link_titles. It never
// writes any other field, nor any episode. The first run fills them in; a second
// run right after writes nothing.
//
// It works on the site's D1 database directly, not through the content API:
// seconds instead of hours, and no new revisions. When to run it:
// docs/production.md, "Refresh the episode columns".
//
// A real run takes a D1 restore point first, and on production a person types a
// confirmation (only Tim runs it). The Cloudflare token comes from the macOS
// keychain (docs/credentials.md) straight into memory, never printed.

import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { changed, COPIED, readEntries, writeCopies, type Change, type Collection, type Entry } from "./lib/episode-columns.ts";
import { d1Ids, d1Run, localRun, restorePointOf } from "./lib/store.ts";

const SITES = {
	local: { d1: "aph-site-staging", cloudflare: null },
	staging: { d1: "aph-site-staging", cloudflare: "aph-cloudflare-d1-token" },
	production: { d1: "aph-production", cloudflare: "aph-cloudflare-production-token" },
} as const;
const NAMES: Record<Collection, string> = { links: "links", last_calls: "Last Calls" };
const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");

const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const { values: args } = parseArgs({ options: { site: { type: "string" }, "dry-run": { type: "boolean", default: false } } });
if (!args.site || !Object.hasOwn(SITES, args.site)) die("--site must be local, staging or production");
const site = SITES[args.site as keyof typeof SITES];
const production = args.site === "production";
const dry = Boolean(args["dry-run"]);
if (production && !dry && !(process.stdin.isTTY && process.stdout.isTTY)) die("on production this runs only from a terminal, where Tim confirms it (try --dry-run)");

let token = "";
if (site.cloudflare) {
	try {
		token = execFileSync("security", ["find-generic-password", "-s", site.cloudflare, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {}
	if (!token) die(`the keychain has no ${site.cloudflare} (docs/credentials.md)`);
}
let run = localRun(siteDir, site.d1);
if (token) {
	try {
		const { accountId, databaseId } = d1Ids(siteDir, site.d1);
		run = d1Run(accountId, databaseId, site.d1, token);
	} catch (e: any) {
		die(e.message);
	}
}

const read = (context = ""): Promise<Entry[]> =>
	readEntries(run).catch((e: any) => die(`${context}${e.message}${/no such column/.test(e.message) ? ". Run schema/2026-12-22-episode-columns.sh on it first (on production: npm run deploy:production)" : ""}`));
const each = (what: (c: Collection) => string) => (Object.keys(COPIED) as Collection[]).map(what).join(", ");

const entries = await read();
const todo = changed(entries);
const count = (list: { collection: Collection }[], c: Collection) => list.filter((e) => e.collection === c).length;
console.log(`D1 ${site.d1} (${args.site}): ${each((c) => `${count(entries, c)} ${NAMES[c]}`)} outside the trash`);

const describe = (c: Change) => `  ${NAMES[c.collection]} ${c.slug}: ${c.fields.map((f) => `${f} ${JSON.stringify(c.have[f])} > ${JSON.stringify(c.want[f])}`).join("; ")}`;
for (const c of todo) console.log(describe(c));
for (const [c, fields] of Object.entries(COPIED) as [Collection, readonly string[]][])
	console.log(`${NAMES[c]}: ${count(todo, c)} ${dry ? "would change" : "to change"} (${fields.map((f) => `${f} ${todo.filter((x) => x.collection === c && x.fields.includes(f)).length}`).join(", ")})`);
const bare = entries.filter((e) => !e.want.episode_label);
if (bare.length) console.log(`note: no episode (or it is in the trash), so its columns stay empty: ${bare.map((e) => e.slug).join(", ")}`);
const waiting = entries.filter((e) => e.pending);
if (waiting.length) console.log(`note: saved changes not yet published; run this again after publishing them: ${waiting.map((e) => e.slug).join(", ")}`);

if (dry) {
	console.log("dry run: nothing was written");
} else if (!todo.length) {
	console.log("nothing to change; nothing was written");
} else {
	if (production) {
		const rl = createInterface({ input: process.stdin, output: process.stdout });
		const phrase = `refresh ${todo.length}`;
		const typed = (await rl.question(`\nAbout to update the episode columns of ${todo.length} records on production.\nType "${phrase}" to go on: `)).trim();
		rl.close();
		if (typed !== phrase) die("not confirmed; nothing was written");
	}
	if (site.cloudflare) {
		const bookmark = restorePointOf(siteDir, site.d1, token);
		if (!bookmark) die(`couldn't take a restore point for ${site.d1} (wrangler d1 time-travel info); nothing was written`);
		console.log(`restore point: ${bookmark}\n  to undo: npx wrangler d1 time-travel restore ${site.d1} --bookmark=${bookmark} (from site/; it also undoes anything else saved to the site since)`);
	}
	const start = Date.now();
	// Locally the values go on wrangler's command line, whose statements have a size limit.
	await writeCopies(run, todo, token ? 500 : 100).catch((e: any) => die(`${e.message}. Some records may be written already; run it again for the rest`));
	const left = changed(await read("written, but it couldn't be read back (run --dry-run to check): "));
	console.log(`wrote ${todo.length} records (${each((c) => `${count(todo, c)} ${NAMES[c]}`)}) in ${((Date.now() - start) / 1000).toFixed(1)} s`);
	if (left.length) {
		console.error(`read back: ${left.length} still differ (changed meanwhile?). Run it again:\n${left.map(describe).join("\n")}`);
		process.exitCode = 1;
	} else console.log(`read back: all ${entries.length} records are up to date`);
}
