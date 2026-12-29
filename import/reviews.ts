// Fills the admin's Reviews list with the listener reviews Tim chose (#14), once.
//
//   node import/reviews.ts --site production --dry-run     prints the quotes, writes nothing
//   node import/reviews.ts --site production
//   node import/reviews.ts --site staging [--dry-run]
//
// import/data/reviews.json says which reviews and which of their words, not the
// words themselves: the text is read from Apple's public review feeds, so
// nothing is retyped. If any review is gone, or its name or text has changed
// since it was chosen, the run stops before writing.
//
// It only creates, and publishes what it creates (docs/decisions/README.md, the
// sixth exception). A review that is there already, in the trash included, is
// left alone, so edits made in the admin stay and a rerun is safe. The one
// exception: a never-published draft with one of its slugs, left by an
// interrupted run, is published. Entries are made one at a time, in the file's
// order, because the home page shows them in the order they were made.
//
// A real run takes a D1 restore point first, and on production a person types a
// confirmation (only Tim runs it). Credentials come from the macOS keychain
// (docs/credentials.md) straight into memory, never printed.
//
// Testing: --site local, with --data and --feeds <folder of us.json, gb.json…>.

import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { entryFor, readFeed, type FeedReview, type Pick } from "./lib/reviews.ts";

const REVIEWS = "reviews";
const SHOW = "955228473";
type Site = { url: string; token: string | null; access: [string, string] | null; d1: string | null; cloudflare: string | null };
const SITES: Record<string, Site> = {
	local: { url: "http://localhost:4321", token: null, access: null, d1: null, cloudflare: null },
	staging: {
		url: "https://aph-site-staging.analytics-power-hour.workers.dev",
		token: "aph-staging-emdash-media-token",
		access: ["aph-staging-access-id", "aph-staging-access-secret"],
		d1: "aph-site-staging",
		cloudflare: "aph-cloudflare-d1-token",
	},
	production: { url: "https://analyticshour.io", token: "aph-production-emdash-media-token", access: null, d1: "aph-production", cloudflare: "aph-cloudflare-production-token" },
};

const here = dirname(fileURLToPath(import.meta.url));
const siteDir = resolve(here, "..", "site");
const { values: args } = parseArgs({
	options: { site: { type: "string" }, "dry-run": { type: "boolean", default: false }, data: { type: "string" }, feeds: { type: "string" } },
});
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const dry = Boolean(args["dry-run"]);
if (!args.site || !Object.hasOwn(SITES, args.site)) die("--site must be production, staging or local");
const site = SITES[args.site!];
const production = args.site === "production";
if (args.site !== "local" && (args.data || args.feeds)) die("--data and --feeds are for testing with --site local");
if (production && !dry && !(process.stdin.isTTY && process.stdout.isTTY)) die("on production this runs only from a terminal, where Tim confirms it (try --dry-run)");

const keychain = (service: string): string => {
	try {
		const v = execFileSync("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
		if (!v) throw new Error();
		return v;
	} catch {
		return die(`the keychain has no ${service} (docs/credentials.md)`);
	}
};

// ---------------------------------------------------------------------------
// The reviews: all of them are read and checked before the site is touched

const picks = JSON.parse(readFileSync(args.data ?? resolve(here, "data", "reviews.json"), "utf8")) as Pick[];
const feeds = new Map<string, FeedReview[]>();
for (const feed of new Set(picks.map((p) => p.feed))) {
	const ids = new Set(picks.filter((p) => p.feed === feed).map((p) => p.id));
	const found: FeedReview[] = [];
	// A page has up to 50 reviews, newest first, and Apple gives 10 pages: read on until the chosen ones are all there.
	for (let page = 1; page <= 10 && ids.size; page++) {
		const address = `https://itunes.apple.com/${feed}/rss/customerreviews/page=${page}/id=${SHOW}/sortby=mostrecent/json`;
		let reviews: FeedReview[] = [];
		try {
			if (args.feeds) reviews = page === 1 ? readFeed(JSON.parse(readFileSync(resolve(args.feeds, `${feed}.json`), "utf8"))) : [];
			else {
				const res = await fetch(address, { signal: AbortSignal.timeout(30_000) });
				if (!res.ok) throw new Error(`HTTP ${res.status}`);
				reviews = readFeed(await res.json());
			}
		} catch (e: any) {
			die(`couldn't read Apple's reviews (${address}): ${e.message}. Nothing was written`);
		}
		if (!reviews.length) break;
		for (const r of reviews) ids.delete(r.id);
		found.push(...reviews);
	}
	feeds.set(feed, found);
}
const problems: string[] = [];
const entries = picks.flatMap((p) => {
	try {
		return [{ slug: `apple-${p.id}`, data: entryFor(p, feeds.get(p.feed)!) }];
	} catch (e: any) {
		problems.push(`${p.reviewer}: ${e.message}`);
		return [];
	}
});
if (problems.length) die(`${problems.length} review(s) aren't as they were when chosen; nothing was written:\n  ${problems.join("\n  ")}`);

// ---------------------------------------------------------------------------
// The site

const siteRequire = createRequire(resolve(siteDir, "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const headers: Record<string, string> = site.access ? { "CF-Access-Client-Id": keychain(site.access[0]), "CF-Access-Client-Secret": keychain(site.access[1]) } : {};
const client = new EmDashClient({ baseUrl: site.url, ...(site.token ? { token: keychain(site.token) } : { devBypass: true }), interceptors: [customHeadersInterceptor(headers)] });

const model = await client.requestRaw("GET", `/schema/collections/${REVIEWS}?includeFields=true`);
if (model.status === 404) die(`${site.url} has no Reviews list yet; nothing was written. Deploy first: it runs schema/2026-12-29-create-reviews.sh`);
await client.assertOk(model);

type Item = { id: string; slug: string; status: string; publishedAt: string | null; data: Record<string, unknown> };
async function listAll(path: string): Promise<Item[]> {
	const out: Item[] = [];
	let cursor: string | undefined;
	do {
		const page = await client.request("GET", `${path}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
		out.push(...page.items);
		cursor = page.nextCursor ?? undefined;
	} while (cursor);
	return out;
}
const have = new Map((await listAll(`/content/${REVIEWS}`)).map((i) => [i.slug, i]));
const trashed = new Set((await listAll(`/content/${REVIEWS}/trash`)).map((i) => i.slug));

const unfinished = (i: Item | undefined) => i?.status === "draft" && !i.publishedAt;
const todo = entries.filter((e) => !trashed.has(e.slug) && (!have.has(e.slug) || unfinished(have.get(e.slug))));
for (const e of entries) {
	const state = trashed.has(e.slug) ? "in the trash, left alone" : !have.has(e.slug) ? "new" : unfinished(have.get(e.slug)) ? "a draft from an interrupted run, to publish" : "there already, left alone";
	console.log(`${e.data.reviewer}, ${e.data.year} (${state})\n  “${e.data.quote}”\n`);
}
console.log(`${site.url}: ${todo.length} to ${dry ? "add (dry run, nothing was written)" : "add"}, ${entries.length - todo.length} left alone`);
if (dry || !todo.length) process.exit(0);

// ---------------------------------------------------------------------------
// Write

if (production) {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const phrase = `add ${todo.length}`;
	const typed = (await rl.question(`\nAbout to publish ${todo.length} reviews on ${site.url}. The home page shows them at once.\nType "${phrase}" to go on: `)).trim();
	rl.close();
	if (typed !== phrase) die("not confirmed; nothing was written");
}
if (site.d1) {
	const out = spawnSync("npx", ["--no-install", "wrangler", "d1", "time-travel", "info", site.d1], {
		cwd: siteDir,
		encoding: "utf8",
		env: { ...process.env, CLOUDFLARE_API_TOKEN: keychain(site.cloudflare!) },
	});
	const bookmark = /bookmark is '([0-9a-f-]+)'/.exec(`${out.stdout}${out.stderr}`)?.[1];
	if (!bookmark) die(`couldn't take a restore point for ${site.d1} (wrangler d1 time-travel info); nothing was written`);
	console.log(`\nrestore point: ${bookmark}\n  to undo: npx wrangler d1 time-travel restore ${site.d1} --bookmark=${bookmark} (from site/; it also undoes anything else saved to the site since)`);
}

const path = (id: string) => `/content/${REVIEWS}/${encodeURIComponent(id)}`;
let added = 0;
for (const e of todo) {
	try {
		const left = have.get(e.slug);
		const id = left?.id ?? (await client.request("POST", `/content/${REVIEWS}`, { slug: e.slug, status: "draft", data: e.data })).item.id;
		await client.request("POST", `${path(id)}/publish`, {});
		const now = (await client.request("GET", path(id))).item as Item;
		// The content API gives a boolean as SQLite stores it (0/1). A draft someone edited since is theirs.
		const differ = left ? [] : Object.entries(e.data).filter(([k, v]) => (k === "active" ? Boolean(now.data[k]) : now.data[k]) !== v).map(([k]) => k);
		if (now.status !== "published" || differ.length) throw new Error(`EmDash holds something else (${[...differ, now.status].join(", ")})`);
		added++;
	} catch (err: any) {
		die(`${e.data.reviewer}: ${err.message}. ${added} added before it; run it again for the rest`);
	}
}
console.log(`\n${added} added and published`);
