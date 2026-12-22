// Link Kinds apply (#110): writes the Kinds Tim reviewed in the Sheet, once.
//
//   node import/link-kinds/apply.ts --site production --dry-run
//   node import/link-kinds/apply.ts --site production
//   node import/link-kinds/apply.ts --site staging --export <csv> --reviewed <csv>   (testing)
//
// Input, neither in the repository: ../design-handoff/link-kinds-export.csv, as
// export.ts wrote it, and link-kinds-reviewed.csv next to it, the Sheet saved as
// CSV. They are joined on link_id. The Sheet's own columns (suggested_change,
// confidence, note) are ignored, except filled_by_claude, for the counts.
//
// Limits (decision 0002, third exception; approved by Tim, Dec 20): one time, on
// existing links listed in the reviewed CSV, and only
//   - kind, where the reviewed "kind" differs from the exported current_kind;
//   - label, only the change in LABEL_CHANGE below.
// It creates and deletes nothing. Everything in the CSVs is checked before the
// site is read; anything unexpected stops the run.
//
// Skipped and listed: a link that is in the trash or gone, isn't published, has
// saved changes not yet published, or whose Kind or label is no longer the
// exported one (edited in the admin since; the admin wins). A link that already
// has the reviewed values counts as done, so a rerun is safe.
//
// Each write goes through EmDash's content API, as in publish/episode.ts: the
// change is saved, then published at once with the publish date the link has.
// If the publish fails, the saved change is discarded, so no draft is left. At
// the end every link is read back: the values, that they are live, the publish
// date, and that no other field changed.
//
// A real run takes a D1 restore point first, and on production a person types a
// confirmation (only Tim runs it). Ctrl-C finishes the links being written, then
// stops. Credentials come from the macOS keychain (docs/credentials.md) straight
// into memory, never printed.

import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { KINDS } from "../lib/links.ts";
import { parseCsv, type Row } from "../lib/reviewed-links.ts";

const LINKS = "links";
const LABEL_CHANGE = { episode: "271", from: "Netflix", to: "Jerry Before Seinfeld" };
/** Columns both CSVs have, which must be the same in both (link_title apart from LABEL_CHANGE). */
const SAME = ["episode_number", "release_date", "episode_title", "position", "link_title", "url", "current_kind", "last_call_giver", "last_status", "archive_url"];
const AT_ONCE = 4;
const SITES = {
	staging: {
		url: "https://aph-site-staging.analytics-power-hour.workers.dev",
		token: "aph-staging-emdash-media-token",
		access: ["aph-staging-access-id", "aph-staging-access-secret"],
		d1: "aph-site-staging",
		cloudflare: "aph-cloudflare-d1-token",
	},
	production: { url: "https://analyticshour.io", token: "aph-production-emdash-media-token", access: null, d1: "aph-production", cloudflare: "aph-cloudflare-production-token" },
} as const;

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const handoff = resolve(repo, "..", "design-handoff");
const { values: args } = parseArgs({
	options: {
		site: { type: "string" },
		"dry-run": { type: "boolean", default: false },
		export: { type: "string" },
		reviewed: { type: "string" },
	},
});
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const dry = Boolean(args["dry-run"]);
if (!args.site || !Object.hasOwn(SITES, args.site)) die("--site must be staging or production");
const site = SITES[args.site as keyof typeof SITES];
const production = args.site === "production";
if (production && (args.export || args.reviewed)) die("--export and --reviewed are for testing on staging");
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
// The CSVs: all of it is checked before the site is touched

function readCsv(path: string, columns: string[]): Row[] {
	try {
		return parseCsv(readFileSync(path, "utf8"), columns);
	} catch (e: any) {
		return die(`${path}: ${e.message}`);
	}
}
const exportPath = resolve(args.export ?? resolve(handoff, "link-kinds-export.csv"));
const reviewedPath = resolve(args.reviewed ?? resolve(handoff, "link-kinds-reviewed.csv"));
const exported = readCsv(exportPath, ["link_id", ...SAME]);
const reviewed = readCsv(reviewedPath, ["link_id", ...SAME, "kind", "filled_by_claude"]);

type Values = { kind: string; label: string };
type Change = { id: string; episode: string; was: Values; want: Values; byClaude: boolean };
const errors: string[] = [];
const name = (r: Row) => `${r.episode_number ? `#${r.episode_number}` : r.episode_title} "${r.link_title}" (${r.link_id || "no link_id"})`;
const byId = new Map<string, Row>();
for (const r of exported) {
	if (!r.link_id || byId.has(r.link_id)) errors.push(`export: ${name(r)}: link_id missing or repeated`);
	byId.set(r.link_id, r);
}
const changes: Change[] = [];
const labels: Change[] = [];
const seen = new Set<string>();
for (const r of reviewed) {
	const e = byId.get(r.link_id);
	if (!r.link_id || seen.has(r.link_id)) errors.push(`${name(r)}: link_id missing or repeated`);
	else if (!e) errors.push(`${name(r)}: not in the export`);
	seen.add(r.link_id);
	if (!(KINDS as readonly string[]).includes(r.kind)) errors.push(`${name(r)}: "${r.kind}" is not a Kind`);
	if (!e) continue;
	const relabelled = r.link_title !== e.link_title;
	const expected = e.episode_number === LABEL_CHANGE.episode && e.link_title === LABEL_CHANGE.from && r.link_title === LABEL_CHANGE.to;
	for (const c of SAME) if (r[c] !== e[c] && !(c === "link_title" && expected)) errors.push(`${name(r)}: ${c} was "${e[c]}" in the export, now "${r[c]}"`);
	if (r.kind === e.current_kind && !relabelled) continue;
	const change = { id: r.link_id, episode: r.episode_number ? `#${r.episode_number}` : r.episode_title, was: { kind: e.current_kind, label: e.link_title }, want: { kind: r.kind, label: r.link_title }, byClaude: r.filled_by_claude === "Y" };
	changes.push(change);
	if (relabelled) labels.push(change);
}
for (const [id, e] of byId) if (id && !seen.has(id)) errors.push(`${name(e)}: in the export, missing from the reviewed CSV`);
if (labels.length > 1) errors.push(`${labels.length} labels changed; one is expected`);
if (errors.length) die(`the reviewed CSV has ${errors.length} problem(s); nothing was written:\n  ${errors.join("\n  ")}`);

const kindChanges = changes.filter((c) => c.want.kind !== c.was.kind);
const blank = kindChanges.filter((c) => !c.was.kind).length;
const count = (list: Change[], byClaude: boolean) => list.filter((c) => c.byClaude === byClaude).length;
console.log(`CSVs: ${reviewed.length} links, the same in both; ${changes.length} to change`);
console.log(`  Kind: ${kindChanges.length} (${blank} blank before, ${kindChanges.length - blank} changed); label: ${labels.length}`);

// ---------------------------------------------------------------------------
// The site

const siteRequire = createRequire(resolve(repo, "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const headers: Record<string, string> = site.access ? { "CF-Access-Client-Id": keychain(site.access[0]), "CF-Access-Client-Secret": keychain(site.access[1]) } : {};
const client = new EmDashClient({ baseUrl: site.url, token: keychain(site.token), interceptors: [customHeadersInterceptor(headers)] });

type Item = {
	id: string;
	status: string;
	data: Record<string, unknown>;
	publishedAt: string | null;
	draftRevisionId?: string | null;
	liveRevisionId?: string | null;
	_rev?: string;
};
/** Every link outside the trash, by id. */
async function allLinks(): Promise<Map<string, Item>> {
	const out = new Map<string, Item>();
	for await (const it of client.listAll(LINKS, { limit: 100 })) out.set((it as Item).id, it as Item);
	return out;
}
const path = (id: string) => `/content/${LINKS}/${encodeURIComponent(id)}`;
async function getLink(id: string): Promise<Item | null> {
	const res = await client.requestRaw("GET", path(id));
	if (res.status === 404) return null;
	if (!res.ok) await client.assertOk(res);
	const { item, _rev } = (await res.json()).data;
	return { ...item, _rev };
}
const valuesOf = (it: Item): Values => ({ kind: String(it.data.kind ?? "").trim(), label: String(it.data.label ?? "").trim() });
const same = (a: Values, b: Values) => a.kind === b.kind && a.label === b.label;
/** Saved changes not yet published. */
const pending = (it: Item) => !!it.draftRevisionId && it.draftRevisionId !== it.liveRevisionId;
/** Why a link is left alone, "done" if it already has the reviewed values, or null: write it. */
function verdict(c: Change, it: Item | null | undefined): string | null {
	if (!it) return "in the trash, or gone";
	if (it.status !== "published") return `not published (${it.status})`;
	if (pending(it)) return "has saved changes that aren't published";
	const now = valuesOf(it);
	if (same(now, c.want)) return "done";
	if (!same(now, c.was)) return `edited since the export: Kind "${now.kind}", label "${now.label}"`;
	return null;
}
const describe = (c: Change) => {
	const parts = [];
	if (c.want.kind !== c.was.kind) parts.push(`${c.was.kind || "(none)"} > ${c.want.kind}`);
	if (c.want.label !== c.was.label) parts.push(`label "${c.was.label}" > "${c.want.label}"`);
	return `${c.episode} "${c.was.label}": ${parts.join("; ")}`;
};

const before = await allLinks();
const todo: Change[] = [];
const done: Change[] = [];
const skipped: { c: Change; why: string }[] = [];
for (const c of changes) {
	const v = verdict(c, before.get(c.id));
	if (v === null) todo.push(c);
	else if (v === "done") done.push(c);
	else skipped.push({ c, why: v });
}
console.log(`${site.url}: ${before.size} links outside the trash\n`);
console.log(`${dry ? "would change" : "to change"}: ${todo.length}`);
for (const c of todo) console.log(`  ${describe(c)}`);

const failed: { c: Change; why: string }[] = [];
const applied: Change[] = [];
function summary() {
	console.log(`\nskipped: ${skipped.length}`);
	for (const s of skipped) console.log(`  ${describe(s.c)}\n    ${s.why} (${s.c.id})`);
	if (failed.length) console.log(`failed: ${failed.length}`);
	for (const f of failed) console.log(`  ${describe(f.c)}\n    ${f.why} (${f.c.id})`);
	console.log(`\nKinds in the CSV: ${count(kindChanges, true)} pre-filled by Claude, ${count(kindChanges, false)} changed by Tim; labels: ${labels.length}`);
	console.log(`links: ${dry ? `${todo.length} would be applied` : `${applied.length} applied`}, ${done.length} already done, ${skipped.length} skipped, ${failed.length} failed`);
}
if (dry) {
	summary();
	console.log("dry run: nothing was written");
	process.exit(0);
}

// ---------------------------------------------------------------------------
// Write

let interrupted = false;
/** Each link as it was just before its write. */
const baseline = new Map<string, Item>();
if (todo.length) {
	if (production) {
		const rl = createInterface({ input: process.stdin, output: process.stdout });
		const phrase = `apply ${todo.length}`;
		const typed = (await rl.question(`\nAbout to change ${todo.length} links on ${site.url}.\nType "${phrase}" to go on: `)).trim();
		rl.close();
		if (typed !== phrase) die("not confirmed; nothing was written");
	}
	const out = spawnSync("npx", ["--no-install", "wrangler", "d1", "time-travel", "info", site.d1], {
		cwd: resolve(repo, "site"),
		encoding: "utf8",
		env: { ...process.env, CLOUDFLARE_API_TOKEN: keychain(site.cloudflare) },
	});
	const bookmark = /bookmark is '([0-9a-f-]+)'/.exec(`${out.stdout}${out.stderr}`)?.[1];
	if (!bookmark) die(`couldn't take a restore point for ${site.d1} (wrangler d1 time-travel info); nothing was written`);
	console.log(`\nrestore point: ${bookmark}\n  to undo: npx wrangler d1 time-travel restore ${site.d1} --bookmark=${bookmark} (from site/; it also undoes anything else saved to the site since)`);
	process.on("SIGINT", () => {
		if (!interrupted) console.log("\nstopping after the links being written (a rerun does the rest)");
		interrupted = true;
	});

	/** What to do after a failed write: tried a few times, since the connection may still be down. */
	async function recheck<T>(failure: string, work: () => Promise<T>): Promise<T> {
		for (const wait of [1, 3, 10]) {
			await new Promise((r) => setTimeout(r, wait * 1000));
			try {
				return await work();
			} catch {}
		}
		throw new Error(`${failure}, and it couldn't be checked or undone: the change may be waiting as an unpublished draft, which a rerun skips. Look at the link in the admin: publish the draft or discard it`);
	}

	async function write(c: Change) {
		// Read again: someone may have edited it since the list was read. _rev makes the save fail if anyone does from here on.
		const now = await getLink(c.id);
		const v = verdict(c, now);
		if (v === "done") return void done.push(c);
		if (v !== null) return void skipped.push({ c, why: v });
		let gone = false;
		let changed = false;
		let live = false;
		const data: Record<string, string> = {};
		if (c.want.kind !== c.was.kind) data.kind = c.want.kind;
		if (c.want.label !== c.was.label) data.label = c.want.label;
		baseline.set(c.id, now!);
		let saved: { item: Item; _rev?: string };
		try {
			saved = await client.request("PUT", path(c.id), { data, _rev: now!._rev });
		} catch (e: any) {
			// The answer may have been lost after it was saved: then a draft is waiting, and it can't be told from an editor's.
			const link = await recheck(`saving failed (${e.message})`, () => getLink(c.id));
			throw new Error(`saving failed (${e.message})${link && pending(link) ? "; the link now has an unpublished change: check it in the admin" : ""}`);
		}
		try {
			await client.request("POST", `${path(c.id)}/publish`, { _rev: saved._rev });
		} catch (e: any) {
			const failure = `publishing failed (${e.message})`;
			await recheck(failure, async () => {
				const link = await getLink(c.id);
				if (!link) return void (gone = true);
				if (verdict(c, link) === "done") return void (live = true); // only the answer was lost
				if (!pending(link)) return; // discarded already, by a try whose answer was lost
				// Take back this run's draft, and only this run's.
				if (link.draftRevisionId !== saved.item.draftRevisionId) return void (changed = true);
				await client.discardDraft(LINKS, c.id);
			});
			if (gone) throw new Error(`${failure}: the link is in the trash, or gone`);
			if (changed) throw new Error(`${failure}, and the link has changed since: check it in the admin`);
			if (!live) throw new Error(`${failure}; the saved change was discarded`);
		}
		applied.push(c);
	}
	const queue = todo.values();
	let n = 0;
	await Promise.all(
		Array.from({ length: AT_ONCE }, async () => {
			for (const c of queue) {
				if (interrupted) return;
				try {
					await write(c);
				} catch (e: any) {
					failed.push({ c, why: e.message });
				}
				if (++n % 50 === 0) console.log(`${n} of ${todo.length}`);
			}
		}),
	);
}

// ---------------------------------------------------------------------------
// Read back

summary();
if (interrupted) console.log("stopped early: run it again for the rest");
const after = await allLinks().catch((e: any) => {
	console.error(`couldn't read the links back (${e.message}). Run it again: it checks the links already done`);
	process.exit(1);
});
const rest = (it: Item) => JSON.stringify(Object.entries(it.data).filter(([k, v]) => k !== "kind" && k !== "label" && v != null).sort(([a], [b]) => a.localeCompare(b)));
const wrong: string[] = [];
for (const c of [...applied, ...done]) {
	const it = after.get(c.id);
	const was = baseline.get(c.id) ?? before.get(c.id)!;
	const v = verdict(c, it);
	if (v !== "done") wrong.push(`${describe(c)}: ${v ?? "still has the old values"} (${c.id})`);
	else if (it!.publishedAt !== was.publishedAt) wrong.push(`${describe(c)}: publish date ${was.publishedAt} is now ${it!.publishedAt} (${c.id})`);
	else if (rest(it!) !== rest(was)) wrong.push(`${describe(c)}: another field changed too (${c.id})`);
}
console.log(wrong.length ? `read back: ${wrong.length} DON'T match:\n  ${wrong.join("\n  ")}` : `read back: all ${applied.length + done.length} have the reviewed values, live, with their publish date and other stored fields unchanged`);
process.exitCode = wrong.length || failed.length || interrupted ? 1 : 0;
