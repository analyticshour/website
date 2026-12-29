// Replaces transcripts of imported episodes, a batch at a time (#20; decision 0007).
//
//   node publish/transcripts.ts <batch-folder> --site production --dry-run
//   node publish/transcripts.ts <batch-folder> --site production
//   node publish/transcripts.ts <batch-folder> --site staging [--dry-run]
//
// The batch folder: batch.json (lib/transcripts.ts has its shape) and one
// NNN.txt per episode, in the format of the bundle's transcript.txt
// (publish/README.md). An episode with "fix" has no file: its old transcript
// stays, with whole words replaced.
//
// Limits (decision 0007): it writes `transcript` and `transcript_source`, and
// nothing else, on live episodes that came from WordPress. It creates and deletes
// nothing. It runs without a person at the keyboard, unlike the other scripts
// that write to production, so everything is checked first, and any problem with
// any episode stops the run before anything is written:
//   - batch.json says when Tim approved the batch's corrections;
//   - the site still holds the transcript the new one was compared with;
//   - that transcript hasn't been edited in the admin since the import;
//   - nothing on the episode is saved but not published;
//   - the new text reads as a finished transcript, and is the same recording as
//     the old one (or, with "other_episode", is not).
// Then a D1 restore point, and each old transcript is saved in replaced/ in the
// batch folder. A failed write stops the run. A rerun skips what is done.
//
// Credentials come from the macOS keychain (docs/credentials.md) straight into
// memory, never printed.

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { canon } from "./lib/record.ts";
import { restorePointOf } from "./lib/store.ts";
import { alreadyFixed, batchProblems, editedAt, fileOf, fingerprint, fixWords, isFix, newTranscript, SAME_RECORDING, shared, textOf, type Batch, type Block } from "./lib/transcripts.ts";

const EPISODES = "episodes";
const SITES = {
	// wrangler dev's copy, for trying the script out: no restore point.
	local: { url: "http://localhost:4321", token: null, access: null, d1: null, cloudflare: null },
	staging: {
		url: "https://aph-site-staging.analytics-power-hour.workers.dev",
		token: "aph-staging-emdash-media-token",
		access: ["aph-staging-access-id", "aph-staging-access-secret"],
		d1: "aph-site-staging",
		cloudflare: "aph-cloudflare-d1-token",
	},
	production: { url: "https://analyticshour.io", token: "aph-production-emdash-media-token", access: null, d1: "aph-production", cloudflare: "aph-cloudflare-production-token" },
} as const;

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const { values: args, positionals } = parseArgs({ allowPositionals: true, options: { site: { type: "string" }, "dry-run": { type: "boolean", default: false } } });
if (positionals.length !== 1) die("usage: node publish/transcripts.ts <batch-folder> --site local|staging|production [--dry-run]");
if (!args.site || !Object.hasOwn(SITES, args.site)) die("--site must be local, staging or production");
const site = SITES[args.site as keyof typeof SITES];
const dry = Boolean(args["dry-run"]);
const dir = resolve(positionals[0]);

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
// The batch: all of it is checked before the site is read

let parsed: unknown;
try {
	parsed = JSON.parse(readFileSync(join(dir, "batch.json"), "utf8"));
} catch (e: any) {
	die(`batch.json: ${e.message}`);
}
const bad = batchProblems(parsed);
if (bad.length) die(`batch.json has ${bad.length} problem(s); nothing was written:\n  ${bad.join("\n  ")}`);
const batch = parsed as Batch;
const problems: string[] = [];
const files = new Map<number, { text: string; blocks: Block[] }>();
for (const e of batch.episodes) {
	if (isFix(e)) continue;
	try {
		const text = readFileSync(join(dir, fileOf(e.number)), "utf8");
		files.set(e.number, { text, blocks: newTranscript(text) });
	} catch (err: any) {
		problems.push(`#${e.number}: ${fileOf(e.number)}: ${err.message}`);
	}
}
if (problems.length) die(`nothing was written:\n  ${problems.join("\n  ")}`);
console.log(`batch: ${batch.episodes.length} episodes; corrections approved: ${batch.approved}`);

// ---------------------------------------------------------------------------
// The site

const siteRequire = createRequire(resolve(siteDir, "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const headers: Record<string, string> = site.access ? { "CF-Access-Client-Id": keychain(site.access[0]), "CF-Access-Client-Secret": keychain(site.access[1]) } : {};
const client = new EmDashClient({ baseUrl: site.url, ...(site.token ? { token: keychain(site.token) } : { devBypass: true }), interceptors: [customHeadersInterceptor(headers)] });

type Item = {
	id: string;
	slug: string;
	status: string;
	data: Record<string, any>;
	publishedAt: string | null;
	draftRevisionId?: string | null;
	liveRevisionId?: string | null;
	seo?: unknown;
	_rev?: string;
};
const path = (id: string) => `/content/${EPISODES}/${encodeURIComponent(id)}`;
async function getEpisode(id: string): Promise<Item> {
	const { item, _rev } = await client.request("GET", path(id));
	return { ...item, _rev };
}
/** Saved changes not yet published. */
const pending = (it: Item) => !!it.draftRevisionId && it.draftRevisionId !== it.liveRevisionId;
/** Everything but the two fields this writes. */
const rest = (it: Item) => canon([it.slug, it.status, it.publishedAt, it.seo ?? null, Object.entries(it.data).filter(([k, v]) => k !== "transcript" && k !== "transcript_source" && v != null)]);

const kept = join(dir, "replaced", args.site!);
const logPath = join(dir, "log.jsonl");
const logged = new Set(
	(existsSync(logPath) ? readFileSync(logPath, "utf8") : "")
		.split("\n")
		.filter(Boolean)
		.map((l) => JSON.parse(l) as { site: string; number: number })
		.filter((l) => l.site === args.site)
		.map((l) => l.number),
);
function log(number: number, what: string, difference: number | null, bookmark: string | null) {
	appendFileSync(logPath, `${JSON.stringify({ at: new Date().toISOString(), site: args.site, number, what, difference_pct: difference, restore_point: bookmark })}\n`);
	logged.add(number);
}
/** Already as wanted. A run that stopped between writing and logging left no line, so it gets one now. */
function alreadyDone(e: Batch["episodes"][number]) {
	done++;
	if (!dry && !logged.has(e.number)) log(e.number, "found done on a rerun; written by an earlier run", isFix(e) ? null : e.difference_pct, null);
}

type Job = { number: number; was: Item; blocks: Block[]; source: string; text: string; about: string; difference?: number };
const jobs: Job[] = [];
let done = 0;
const ids = new Map<number, string[]>();
for await (const it of client.listAll(EPISODES, { limit: 50 })) {
	const n = (it as Item).data?.episode_number;
	if (typeof n === "number") ids.set(n, [...(ids.get(n) ?? []), (it as Item).id]);
}
for (const e of batch.episodes) {
	const say = (why: string) => void problems.push(`#${e.number}: ${why}`);
	const found = ids.get(e.number) ?? [];
	if (found.length !== 1) {
		say(found.length ? `${found.length} episodes have this number` : "not on the site");
		continue;
	}
	const it = await getEpisode(found[0]);
	const old = textOf(it.data.transcript);
	const now = fingerprint(old);
	if (!it.data.legacy_path) {
		say("not an imported episode; publish/episode.ts updates its own");
		continue;
	}
	if (it.status !== "published") say(`not live (${it.status})`);
	if (pending(it)) say("has saved changes that aren't published; publish or discard them in the admin");
	let blocks: Block[];
	let about: string;
	let source: string;
	if (isFix(e)) {
		source = String(it.data.transcript_source ?? "");
		let fixed;
		try {
			// Done on an earlier run: the site holds the old transcript, saved then, with these fixes.
			const saved = join(kept, fileOf(e.number).replace(".txt", ".json"));
			if (existsSync(saved) && alreadyFixed(JSON.parse(readFileSync(saved, "utf8")).transcript ?? [], e.fix, old)) {
				alreadyDone(e);
				continue;
			}
			fixed = fixWords((it.data.transcript ?? []) as Block[], e.fix);
		} catch (err: any) {
			say(err.message);
			continue;
		}
		blocks = fixed.blocks;
		about = `${fixed.count} word(s) fixed`;
	} else {
		const f = files.get(e.number)!;
		source = "runbook";
		blocks = f.blocks;
		if (old === textOf(blocks) && it.data.transcript_source === source) {
			alreadyDone(e);
			continue;
		}
		const same = shared(old, f.text);
		if (old.trim() && same < SAME_RECORDING && !e.other_episode) say(`shares only ${Math.round(same * 100)}% with the old transcript: another episode's? If the old one was wrong, set "other_episode": true`);
		if (e.other_episode && same >= SAME_RECORDING) say(`"other_episode", but it shares ${Math.round(same * 100)}% with the old transcript`);
		about = `new transcript, ${blocks.length} turns, ${e.difference_pct}% different`;
	}
	const copy = join(kept, fileOf(e.number).replace(".txt", ".json"));
	if (existsSync(copy) && textOf(JSON.parse(readFileSync(copy, "utf8")).transcript) !== old) say("this folder already keeps another old transcript of it; use a new batch folder");
	if (now !== e.replaces) say("the site's transcript isn't the one this was compared with (changed since?)");
	if (!e.edited_ok) {
		const { items, total } = await client.request("GET", `${path(it.id)}/revisions?limit=100`);
		// EmDash drops an entry's revisions beyond the newest 50, and an old edit with them.
		if (total >= 50) say(`has ${total} revisions, too many to be sure it wasn't edited; look, then set "edited_ok": true`);
		const when = editedAt(items);
		if (when) say(`its transcript was edited in the admin on ${when.slice(0, 10)}; if that can go, set "edited_ok": true`);
	}
	jobs.push({ number: e.number, was: it, blocks, source, text: textOf(blocks), about, difference: isFix(e) ? undefined : e.difference_pct });
}
if (problems.length) die(`${problems.length} problem(s) on ${site.url}; nothing was written:\n  ${problems.join("\n  ")}`);
console.log(`${site.url}: ${jobs.length} to write, ${done} already done`);
for (const j of jobs) console.log(`  #${j.number} ${j.was.slug}: ${j.about}`);
if (dry || !jobs.length) {
	console.log(dry ? "dry run: nothing was written" : "nothing to write");
	process.exit(0);
}

// ---------------------------------------------------------------------------
// Write

const bookmark = site.d1 && restorePointOf(siteDir, site.d1, keychain(site.cloudflare));
if (site.d1 && !bookmark) die(`couldn't take a restore point for ${site.d1} (wrangler d1 time-travel info); nothing was written`);
if (bookmark) console.log(`restore point: ${bookmark}\n  to undo: npx wrangler d1 time-travel restore ${site.d1} --bookmark=${bookmark} (from site/; it also undoes anything else saved to the site since)`);

mkdirSync(kept, { recursive: true });
const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

/** Live, with the new transcript, and nothing else changed. */
const landed = (j: Job, it: Item) => it.status === "published" && !pending(it) && textOf(it.data.transcript) === j.text && String(it.data.transcript_source ?? "") === j.source;

async function write(j: Job) {
	// The old one first. A rerun never overwrites it.
	const name = fileOf(j.number);
	if (!existsSync(join(kept, name.replace(".txt", ".json")))) {
		writeFileSync(join(kept, name), `${textOf(j.was.data.transcript)}\n`);
		writeFileSync(join(kept, name.replace(".txt", ".json")), JSON.stringify({ transcript: j.was.data.transcript ?? null, transcript_source: j.was.data.transcript_source ?? null }, null, 1));
	}
	// _rev makes the save fail if anyone has changed the episode since it was checked.
	let saved: { item: Item; _rev?: string };
	try {
		saved = await client.request("PUT", path(j.was.id), { data: { transcript: j.blocks, transcript_source: j.source }, _rev: j.was._rev });
	} catch (e: any) {
		// It may have been saved and only the answer lost: then a draft with this very transcript is waiting.
		let left = "may be waiting";
		for (const s of [2, 10, 30]) {
			await wait(s);
			try {
				const it = await getEpisode(j.was.id);
				left = pending(it) ? "is waiting" : "";
				if (!left) break;
				const { live, draft } = await client.compare(EPISODES, j.was.id);
				if (textOf(draft?.transcript) === j.text && canon({ ...draft, transcript: 0, transcript_source: 0 }) === canon({ ...live, transcript: 0, transcript_source: 0 })) {
					await client.discardDraft(EPISODES, j.was.id);
					left = "";
				}
				break;
			} catch {}
		}
		throw new Error(`saving failed (${e.message})${left ? `; an unpublished change ${left}: look at the episode in the admin, and discard the change if it is only this transcript` : "; the site shows nothing waiting"}`);
	}
	try {
		await client.request("POST", `${path(j.was.id)}/publish`, { _rev: saved._rev });
	} catch (e: any) {
		// Take back this run's draft, and only this run's, unless only the answer was lost.
		let known = false;
		for (const s of [2, 10, 30]) {
			await wait(s);
			let it: Item;
			try {
				it = await getEpisode(j.was.id);
				known = true;
				if (landed(j, it)) break;
				if (pending(it) && it.draftRevisionId === saved.item.draftRevisionId) await client.discardDraft(EPISODES, j.was.id);
			} catch {
				known = false;
				continue;
			}
			throw new Error(`publishing failed (${e.message}); ${pending(it) && it.draftRevisionId !== saved.item.draftRevisionId ? "someone else's change is waiting: look at it in the admin" : "the saved change was discarded"}`);
		}
		if (!known) throw new Error(`publishing failed (${e.message}), and it couldn't be checked or undone: the new transcript may be waiting as an unpublished change. Look at the episode in the admin and discard it`);
	}
	const it = await getEpisode(j.was.id).catch(async () => {
		await wait(10);
		return getEpisode(j.was.id);
	});
	if (!landed(j, it)) throw new Error("read back: the site doesn't show the new transcript; look at the episode in the admin");
	if (rest(it) !== rest(j.was)) throw new Error("read back: another field changed too; look at the episode in the admin");
}
let written = 0;
for (const j of jobs) {
	try {
		await write(j);
	} catch (e: any) {
		console.error(`error: #${j.number}: ${e.message}\nstopped: ${written} written, ${jobs.length - written} not. Run it again for the rest once this one is sorted out`);
		process.exit(1);
	}
	written++;
	log(j.number, j.about, j.difference ?? null, bookmark);
	console.log(`#${j.number}: written, and read back from the site`);
}
console.log(`done: ${written} written`);
