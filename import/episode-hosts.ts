// Hosts backfill (#93): gives the past episodes their hosts.
//
//   node import/episode-hosts.ts --url http://localhost:4321 [--dry-run]
//   EMDASH_TOKEN=... EMDASH_HEADERS=... node import/episode-hosts.ts --url https://staging.example.com --dry-run
//   EMDASH_TOKEN=... node import/episode-hosts.ts --url https://analyticshour.io --dry-run
//
// Reads data/episode-hosts.json (hosts by episode slug, up to #315; where they come
// from is in its _comment) and, through EmDash's content API, gives each of those
// episodes its hosts in the `episode_hosts` taxonomy, in one write per episode.
// An episode that has a host already is left alone, so a rerun changes nothing and
// can't undo an edit made in the admin. Nothing else is written: terms are kept apart
// from the episode's fields (no new revision, nothing republished, a scheduled
// episode stays scheduled). New episodes get theirs from publish/episode.ts.
//
// Auth, as in the other imports: a localhost URL uses the dev bypass; any other
// needs EMDASH_TOKEN (content:read, content:write), from the environment only,
// never printed. EMDASH_HEADERS (newline-separated "Name: Value") is sent when
// set (staging's Access service token). Restore point first on staging and
// production (docs/production.md, "Hosts per episode, once").

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const COLLECTION = "episodes";
const TAXONOMY = "episode_hosts";
const here = dirname(fileURLToPath(import.meta.url));

const { values: args } = parseArgs({
	options: {
		url: { type: "string", default: "http://localhost:4321" },
		"dry-run": { type: "boolean", default: false },
	},
});
const url = args.url!.replace(/\/$/, "");
const dry = Boolean(args["dry-run"]);
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
if (!/^https?:\/\/[^\s/]+$/.test(url)) die("--url must be an origin like https://example.com, with no path");
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url);
if (!isLocal && !process.env.EMDASH_TOKEN) die("EMDASH_TOKEN is not set (required for a non-local --url)");

const wanted = Object.entries(JSON.parse(readFileSync(resolve(here, "data", "episode-hosts.json"), "utf8")).episodes as Record<string, string[]>);

const siteRequire = createRequire(resolve(here, "..", "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor, parseHeadersFromEnv } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const client = new EmDashClient({
	baseUrl: url,
	...(isLocal ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

const res = await client.requestRaw("GET", `/taxonomies/${TAXONOMY}`);
if (!(res.headers.get("content-type") ?? "").includes("json")) die(`${url} answered HTTP ${res.status}, not the EmDash API (are the Access headers right?)`);
const def = res.ok ? (await res.json()).data?.taxonomy : null;
if (!def?.collections?.includes(COLLECTION)) die(`${url}: there is no ${TAXONOMY} taxonomy on ${COLLECTION}; nothing was written. Run schema/2026-12-31-create-episode-hosts-taxonomy.sh first.`);
const termIds = new Map<string, string>();
for (const t of (await client.terms(TAXONOMY, { includeCounts: false })).items as { id: string; slug: string }[]) termIds.set(t.slug, t.id);
const unknown = [...new Set(wanted.flatMap(([, hosts]) => hosts))].filter((h) => !termIds.has(h));
if (unknown.length) die(`${url}: no such host: ${unknown.join(", ")}; nothing was written`);

type Episode = { id: string; slug: string; data?: { title?: string } };
const episodes = new Map<string, Episode>();
for await (const it of client.listAll(COLLECTION, { limit: 100 })) episodes.set((it as Episode).slug, it as Episode);

const missing: string[] = [];
const differ: string[] = [];
const perHost = new Map<string, number>();
let given = 0;
let had = 0;
for (const [slug, hosts] of wanted) {
	const ep = episodes.get(slug);
	if (!ep) {
		missing.push(slug);
		continue;
	}
	const path = `/content/${COLLECTION}/${encodeURIComponent(ep.id)}/terms/${TAXONOMY}`;
	const have = ((await client.request("GET", path)).terms as { slug: string }[]).map((t) => t.slug);
	if (have.length) {
		had++;
		if ([...have].sort().join() !== [...hosts].sort().join()) differ.push(`${slug}: ${have.join(", ")} (the file: ${hosts.join(", ")})`);
		continue;
	}
	given++;
	for (const h of hosts) perHost.set(h, (perHost.get(h) ?? 0) + 1);
	// `expected: []`: refuse if a host was added since the read.
	if (!dry) await client.request("POST", path, { termIds: hosts.map((h) => termIds.get(h)!), expected: [] });
}
console.log(`episodes: ${given} ${dry ? "would be given hosts" : "given hosts"}, ${had} already have hosts (left alone)`);
if (perHost.size) console.log(`  ${[...perHost].map(([h, n]) => `${h} ${n}`).join(", ")}`);
if (differ.length) console.log(`already have other hosts than the file, left alone (${differ.length}):\n  ${differ.join("\n  ")}`);
if (missing.length) console.log(`in the file but not on the site, skipped (${missing.length}): ${missing.join(", ")}`);
const rest = [...episodes.keys()].filter((s) => !wanted.some(([slug]) => slug === s));
if (rest.length) console.log(`on the site but not in the file (${rest.length}): ${rest.join(", ")}`);
console.log(dry ? "dry run: nothing written" : "done");
