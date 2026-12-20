// Guests backfill (#50): gives the imported episodes the guests WordPress had.
//
//   node import/guests.ts --url http://localhost:4321 [--dry-run]
//   EMDASH_TOKEN=... EMDASH_HEADERS=... node import/guests.ts --url https://staging.example.com --dry-run
//   EMDASH_TOKEN=... node import/guests.ts --url https://analyticshour.io --dry-run
//
// Reads the staged raw import (--db, default import/.work/raw.db: the copy the
// cutover import used) for each WordPress post's guests, applies
// data/guests.json (lib/guests.ts), then, through EmDash's content API:
//   1. picks the episodes still without any guest: the episode with the post's
//      slug, unless it already has a guest (set in the admin, or by an earlier
//      run) or the publish script made it (transcript_source "runbook");
//   2. creates the guest terms those episodes need that the site lacks. A term
//      that exists is left as it is, even if its name differs (corrected in the
//      admin): listed, not changed;
//   3. gives each of those episodes its guests, in one write per episode;
//   4. hosts are never guests (Tim, Dec 20; data/guests.json "hosts"): takes them
//      off as guests where WordPress listed them, and makes a Last Call given by
//      one of them under "guest" a host's. Only that field; a Last Call with admin
//      changes not yet published is listed, not changed.
//
// It is a one-time run: an episode that has a guest is never touched again, so a
// rerun can't put back a guest removed in the admin, or add one twice under an
// old slug. Terms are written apart from the episode's fields (no new revision,
// nothing republished). Posts with guests but no episode are listed.
//
// Auth, as in the other imports: a localhost URL uses the dev bypass; any other
// needs EMDASH_TOKEN (content:read, content:write), from the environment only,
// never printed. EMDASH_HEADERS (newline-separated "Name: Value") is sent when
// set (staging's Access service token). Restore point first on staging and
// production (docs/production.md, "Guests, once").

import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { GUESTS_QUERY, guestsByPost, isHostName, loadCorrections, type Guest, type RawGuestRow } from "./lib/guests.ts";

const COLLECTION = "episodes";
const TAXONOMY = "guests";
const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");

const { values: args } = parseArgs({
	options: {
		db: { type: "string", default: resolve(here, ".work", "raw.db") },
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

// ---------------------------------------------------------------------------
// Source

let rows: RawGuestRow[] = [];
try {
	const db = new DatabaseSync(args.db!, { readOnly: true });
	rows = db.prepare(GUESTS_QUERY).all() as RawGuestRow[];
	db.close();
} catch (e: any) {
	die(`can't read the guests from ${args.db}: ${e.message}`);
}
if (!rows.length) die(`${args.db} has no WordPress guests; is it the staged raw import?`);
const corrections = loadCorrections();
const { byPost, guests, skipped, hostsLeftOut } = guestsByPost(rows, corrections);
console.log(`source: ${rows.length} guest assignments on ${byPost.size} posts, ${guests.size} guests${skipped.length ? `; ${skipped.length} skipped` : ""}${hostsLeftOut ? `; ${hostsLeftOut} were hosts, left out` : ""} (data/guests.json)`);

// ---------------------------------------------------------------------------
// Target

const siteRequire = createRequire(resolve(repo, "site", "package.json"));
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
if (!def?.collections?.includes(COLLECTION)) die(`${url}: there is no ${TAXONOMY} taxonomy on ${COLLECTION}; nothing was written. Run schema/2026-12-19-create-guests-taxonomy.sh first.`);

const termIds = new Map<string, string>();
const termLabels = new Map<string, string>();
for (const t of (await client.terms(TAXONOMY, { includeCounts: false })).items as { id: string; slug: string; label: string }[]) {
	termIds.set(t.slug, t.id);
	termLabels.set(t.slug, t.label);
}

type Episode = { id: string; slug: string; data?: { transcript_source?: string | null } };
const episodes = new Map<string, Episode>();
for await (const it of client.listAll(COLLECTION, { limit: 100 })) episodes.set((it as Episode).slug, it as Episode);

const noEpisode: string[] = [];
const fromScript: string[] = [];
let haveGuests = 0;
const todo: { post: string; path: string; want: Guest[] }[] = [];
for (const [post, want] of [...byPost].sort(([a], [b]) => a.localeCompare(b))) {
	const ep = episodes.get(post);
	if (!ep) {
		noEpisode.push(post);
		continue;
	}
	if (ep.data?.transcript_source === "runbook") {
		fromScript.push(post);
		continue;
	}
	const path = `/content/${COLLECTION}/${encodeURIComponent(ep.id)}/terms/${TAXONOMY}`;
	const have: unknown[] = (await client.request("GET", path)).terms;
	if (have.length) {
		haveGuests++;
		continue;
	}
	todo.push({ post, path, want });
}

const needed = new Map<string, Guest>();
for (const t of todo) for (const g of t.want) needed.set(g.slug, g);
let created = 0;
const renamed: string[] = [];
for (const g of [...needed.values()].sort((a, b) => a.slug.localeCompare(b.slug))) {
	if (termIds.has(g.slug)) {
		if (termLabels.get(g.slug) !== g.label) renamed.push(`${g.slug}: "${termLabels.get(g.slug)}" (WordPress: "${g.label}")`);
		continue;
	}
	created++;
	if (dry) continue;
	const out = await client.request("POST", `/taxonomies/${TAXONOMY}/terms`, { slug: g.slug, label: g.label });
	termIds.set(g.slug, (out.term ?? out).id);
}
console.log(`guest terms: ${created} ${dry ? "would be created" : "created"}, ${needed.size - created} already there`);
if (renamed.length) console.log(`  named differently on the site, left alone (${renamed.length}):\n    ${renamed.join("\n    ")}`);

const added: string[] = [];
for (const t of todo) {
	added.push(`${t.post}: ${t.want.map((g) => g.slug).join(", ")}`);
	if (dry) continue;
	// `expected: []`: refuse if a guest was added since the read.
	await client.request("POST", t.path, { termIds: t.want.map((g) => termIds.get(g.slug)!), expected: [] });
}
console.log(`episodes: ${todo.length} ${dry ? "would get guests" : "given guests"}, ${haveGuests} already have guests (left alone)`);
if (added.length && added.length <= 20) console.log(`  ${added.join("\n  ")}`);
if (noEpisode.length) console.log(`posts with guests but no episode on the site, skipped (${noEpisode.length}): ${noEpisode.join(", ")}`);
if (fromScript.length) console.log(`episodes the publish script made, left alone (${fromScript.length}): ${fromScript.join(", ")}`);
// ---------------------------------------------------------------------------
// Hosts are never guests (Tim, Dec 20)

const hostSlugs = new Set(corrections.hosts.map((h) => h.slug));
// Where WordPress listed a host as a guest (after splits), the episode may have them as one.
const hostPosts = new Set(
	rows.filter((r) => hostSlugs.has(r.slug) || (corrections.split[r.slug] ?? []).some((g) => hostSlugs.has(g.slug))).map((r) => r.post),
);
const offAsGuest: string[] = [];
for (const post of [...hostPosts].sort()) {
	const ep = episodes.get(post);
	if (!ep || ep.data?.transcript_source === "runbook") continue;
	const path = `/content/${COLLECTION}/${encodeURIComponent(ep.id)}/terms/${TAXONOMY}`;
	const have: { id: string; slug: string }[] = (await client.request("GET", path)).terms;
	const keep = have.filter((t) => !hostSlugs.has(t.slug));
	if (keep.length === have.length) continue;
	offAsGuest.push(`${post}: ${have.filter((t) => hostSlugs.has(t.slug)).map((t) => t.slug).join(", ")}`);
	if (!dry) await client.request("POST", path, { termIds: keep.map((t) => t.id), expected: have.map((t) => t.id) });
}
console.log(`hosts taken off as guests: ${offAsGuest.length} episode(s)${dry ? " would be" : ""}${offAsGuest.length ? `\n  ${offAsGuest.join("\n  ")}` : ""}`);

type LastCall = { id: string; slug: string; status: string; draftRevisionId?: string | null; liveRevisionId?: string | null; data?: { giver_name?: string; giver_role?: string } };
const madeHost: string[] = [];
const pendingCalls: string[] = [];
for await (const it of client.listAll("last_calls", { limit: 100 })) {
	const lc = it as LastCall;
	if (lc.data?.giver_role !== "guest" || !isHostName(lc.data.giver_name ?? "", corrections.hosts)) continue;
	// A live Last Call with admin changes not yet published: changing it would publish them too.
	if (lc.status === "published" && lc.draftRevisionId && lc.draftRevisionId !== lc.liveRevisionId) {
		pendingCalls.push(lc.slug);
		continue;
	}
	madeHost.push(`${lc.slug} (${lc.data.giver_name})`);
	if (dry) continue;
	const updated = await client.request("PUT", `/content/last_calls/${encodeURIComponent(lc.id)}`, { data: { giver_role: "host" } });
	if (lc.status === "published") await client.request("POST", `/content/last_calls/${encodeURIComponent(updated.item.id)}/publish`, {});
}
console.log(`Last Calls made a host's: ${madeHost.length}${dry ? " would be" : ""}${madeHost.length ? `\n  ${madeHost.join("\n  ")}` : ""}`);
if (pendingCalls.length) console.log(`Last Calls by a host under "guest", left alone (admin changes not yet published; fix in the admin): ${pendingCalls.join(", ")}`);

console.log(dry ? "dry run: nothing written" : "done");
