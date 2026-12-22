// Link Kinds export (#110): the links Tim reviews in a Sheet, as a CSV.
//
//   node import/link-kinds/export.ts [--out ../design-handoff/link-kinds-export.csv]
//
// Reads production and writes only the CSV: no content writes, no schema
// changes. It can be rerun any time; a rerun replaces the CSV. The CSV is not
// in the repository.
//
// Scope: every link not in the trash, with or without a Kind, on
//   - episodes #250 and later, scheduled ones and drafts included (a draft with
//     no number and no date is left out: nothing says it is recent);
//   - episodes with no number (bonus) released on or after #250's release date.
// A link's episode is its own Episode, or its Last Call's when it has none
// (counted in the report). One row per link, newest episode first (one with no
// date yet comes before the rest), then by position.
//
// The rows come from one SELECT on production's D1. The check counts the same
// links another way, through EmDash's content API (each episode's links, as the
// admin lists them), and compares the ids: if the two differ, or a link_id
// repeats, nothing is written and the exit code is 1.
//
// Credentials come from the macOS keychain (docs/credentials.md) straight into
// memory, never printed: the Cloudflare production token (D1) and the
// production content token.

import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { KINDS } from "../lib/links.ts";

const FIRST_EPISODE = 250;
const SITE = "https://analyticshour.io";
const DATABASE = "aph-production";
const COLUMNS = ["link_id", "episode_number", "release_date", "episode_title", "position", "link_title", "url", "current_kind", "last_call_giver", "last_status", "archive_url"] as const;

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { values: args } = parseArgs({
	options: { out: { type: "string", default: resolve(repo, "..", "design-handoff", "link-kinds-export.csv") } },
});
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(1);
};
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
// The rows, from D1. In a reference, the link (or Last Call) is the relation's
// parent and the episode its child.

type Row = {
	link_id: string;
	link_title: string | null;
	url: string | null;
	kind: string | null;
	position: number | null;
	last_status: string | null;
	archive_url: string | null;
	/** The link has saved admin changes that aren't published yet. */
	pending: number;
	own_episode: string | null;
	call_id: string | null;
	giver_name: string | null;
	episode_id: string | null;
	episode_number: number | null;
	episode_title: string | null;
	episode_trashed: number | null;
	episode_date: string | null;
};
const target = (relation: string, parent: string) =>
	`(SELECT r.child_group FROM _emdash_content_references r JOIN _emdash_relations n ON n.id = r.relation_id WHERE n.slug = '${relation}' AND r.parent_group = ${parent}.translation_group)`;
const SQL = `
SELECT l.id AS link_id, l.label AS link_title, l.url, l.kind, l.position, l.last_status, l.archive_url,
	(l.draft_revision_id IS NOT NULL AND l.draft_revision_id IS NOT l.live_revision_id) AS pending,
	${target("links_episode", "l")} AS own_episode,
	c.id AS call_id, c.giver_name,
	e.id AS episode_id, e.episode_number, e.title AS episode_title, (e.deleted_at IS NOT NULL) AS episode_trashed,
	CASE WHEN e.status = 'scheduled' THEN e.scheduled_at ELSE e.published_at END AS episode_date
FROM ec_links l
LEFT JOIN ec_last_calls c ON c.translation_group = ${target("links_last_call", "l")} AND c.deleted_at IS NULL
LEFT JOIN ec_episodes e ON e.translation_group = COALESCE(${target("links_episode", "l")}, ${target("last_calls_episode", "c")})
WHERE l.deleted_at IS NULL`;

function select(sql: string): Row[] {
	const out = spawnSync("npx", ["--no-install", "wrangler", "d1", "execute", DATABASE, "--env", "production", "--remote", "--json", "--command", sql.replace(/\s+/g, " ").trim()], {
		cwd: resolve(repo, "site"),
		encoding: "utf8",
		env: { ...process.env, CLOUDFLARE_API_TOKEN: keychain("aph-cloudflare-production-token") },
		maxBuffer: 64 * 1024 * 1024,
	});
	if (out.status !== 0) die(`reading D1 ${DATABASE} failed: ${(out.stderr || out.stdout || String(out.error)).trim().split("\n").slice(-5).join(" ")}`);
	return JSON.parse(out.stdout)[0].results;
}
const all = select(SQL);

const eastern = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** YYYY-MM-DD in Eastern time; "" for an episode with no date yet. */
const releaseDate = (iso: string | null) => (iso ? eastern.format(new Date(iso)) : "");

// ---------------------------------------------------------------------------
// The episodes in scope, and each one's links, from the content API.

const siteRequire = createRequire(resolve(repo, "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const client = new EmDashClient({ baseUrl: SITE, token: keychain("aph-production-emdash-media-token") });

type Episode = { id: string; status: string; publishedAt: string | null; scheduledAt: string | null; data: { episode_number?: number | null; title?: string } };
const episodes: Episode[] = [];
for await (const it of client.listAll("episodes", { limit: 100 })) episodes.push(it as Episode);
const dateOf = (e: Episode) => releaseDate(e.status === "scheduled" ? e.scheduledAt : e.publishedAt);
const first = episodes.find((e) => e.data.episode_number === FIRST_EPISODE);
const since = first ? dateOf(first) : "";
if (!since) die(`there is no #${FIRST_EPISODE} with a release date on ${SITE}`);
const inScope = (number: number | null | undefined, date: string) => (number != null ? number >= FIRST_EPISODE : date >= since);
const scoped = episodes.filter((e) => inScope(e.data.episode_number, dateOf(e)));

const apiIds = new Set<string>();
async function linksOf(e: Episode) {
	let cursor: string | undefined;
	do {
		const q = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
		const page = await client.request("GET", `/content/episodes/${e.id}/references/links_episode/parents?${q}`);
		for (const p of page.parents) apiIds.add(p.id);
		cursor = page.nextCursor ?? undefined;
	} while (cursor);
}
// A few at a time: quick, and light on the live site.
for (let i = 0; i < scoped.length; i += 5) await Promise.all(scoped.slice(i, i + 5).map(linksOf));

// ---------------------------------------------------------------------------
// Scope and order

const rows = all
	.filter((r) => r.episode_id && !r.episode_trashed && inScope(r.episode_number, releaseDate(r.episode_date)))
	.map((r) => ({ ...r, release_date: releaseDate(r.episode_date), kind: r.kind || null }))
	.sort(
		(a, b) =>
			(b.release_date || "9999").localeCompare(a.release_date || "9999") ||
			(b.episode_number ?? 0) - (a.episode_number ?? 0) ||
			a.episode_id!.localeCompare(b.episode_id!) ||
			(a.position ?? Infinity) - (b.position ?? Infinity) || // NaN when both are missing: falls through
			a.link_id.localeCompare(b.link_id),
	);

// ---------------------------------------------------------------------------
// Check, then write

const ids = new Set(rows.map((r) => r.link_id));
if (ids.size !== rows.length) die(`${rows.length - ids.size} link_ids repeat; nothing was written`);
const viaCall = rows.filter((r) => !r.own_episode);
const direct = new Set(rows.filter((r) => r.own_episode).map((r) => r.link_id));
const onlyD1 = [...direct].filter((id) => !apiIds.has(id));
const onlyApi = [...apiIds].filter((id) => !direct.has(id));
if (onlyD1.length || onlyApi.length)
	die(`the two counts differ: D1 ${direct.size}, content API ${apiIds.size}. Only in D1: ${onlyD1.join(", ") || "none"}. Only in the API: ${onlyApi.join(", ") || "none"}. Nothing was written; run it again if someone was editing links, or publish an episode's saved changes to its Links first`);

const esc = (v: string | number | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
const line = (r: (typeof rows)[number]) =>
	[r.link_id, r.episode_number, r.release_date, r.episode_title, r.position, r.link_title, r.url, r.kind, r.call_id ? r.giver_name || "(no name)" : "", r.last_status, r.archive_url].map(esc).join(",");
writeFileSync(args.out!, [COLUMNS.join(","), ...rows.map(line)].join("\n") + "\n");

// ---------------------------------------------------------------------------
// Report

const count = (kind: string | null) => rows.filter((r) => r.kind === kind).length;
const unknown = [...new Set(rows.map((r) => r.kind))].filter((k) => k !== null && !(KINDS as readonly string[]).includes(k));
const withLinks = new Set(rows.map((r) => r.episode_id));
const list = (title: string, found: Row[]) => {
	console.log(`${title}: ${found.length}`);
	for (const r of found) console.log(`  ${r.link_id} ${r.episode_number === null ? r.episode_title : `#${r.episode_number}`}: ${r.link_title}`);
};
console.log(`wrote ${resolve(args.out!)}`);
console.log(`rows: ${rows.length} (link_ids unique; content API: ${apiIds.size} links on the same episodes, the same ids${viaCall.length ? `, plus ${viaCall.length} through their Last Call` : ""})`);
console.log(`episodes: ${withLinks.size} with links, of ${scoped.length} in scope (#${FIRST_EPISODE} and later, and bonus episodes since ${since})`);
for (const e of scoped) if (!withLinks.has(e.id)) console.log(`  no links: ${e.data.episode_number == null ? "" : `#${e.data.episode_number} `}${e.data.title}`);
console.log(`no Kind: ${count(null)}`);
for (const k of KINDS) console.log(`  ${k}: ${count(k)}`);
console.log(`Kinds not on the list: ${unknown.length ? unknown.map((k) => `"${k}" (${count(k)})`).join(", ") : "none"}`);
list("on a Kind that isn't on the list", rows.filter((r) => r.kind && unknown.includes(r.kind)));
list("no Episode set, in scope through their Last Call", viaCall);
list("anywhere on the site, with no episode at all (not in the CSV)", all.filter((r) => !r.episode_id));
list("anywhere on the site, on an episode in the trash (not in the CSV)", all.filter((r) => r.episode_trashed));
list("with admin changes not yet published (the CSV has the live values)", rows.filter((r) => r.pending));
list("a title or URL a spreadsheet could read as a formula", rows.filter((r) => /^[=+@-]/.test(r.link_title ?? "") || /^[=+@-]/.test(r.url ?? "")));
