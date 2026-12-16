// Creates the show's sponsors, past and current, and Stape's link for each
// episode, in EmDash's `sponsors` and `sponsor_links` collections.
//
//   node import/sponsors.ts --url http://localhost:4321 [--dry-run]
//     [--stape-links ../design-handoff/stape-tracker.csv]
//
// Reads import/data/sponsors.json, the logos in import/data/sponsor-logos/ (PNG
// only: EmDash refuses SVG uploads) and the Stape tracker. A sponsor's dates are
// the publish dates of its first and last episode on the target site, so run
// transform.ts first. Sponsors are edited in the admin from then on: anything
// that already exists is never changed or brought back from the trash, so a
// rerun only adds what is missing (a link the tracker has gained since, say).
// Three exceptions: a sponsor that has no logo gets the one here, if there is
// one, and the dark box that goes with it (its other fields stay as they are); a never-published draft with one of this import's slugs is
// published (an interrupted run left it), and a link in the trash is recognised
// by its slug only, so a handmade one that was trashed is made again.
//
// Same --url rules, dev bypass, EMDASH_TOKEN and EMDASH_HEADERS as hosts.ts.
// Run schema/2026-12-16-create-sponsors.sh first.

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { contentHash, imageFieldValue, TargetLibrary, type SourceMedia } from "./lib/media.ts";
import { readStapeLinks } from "./lib/stape-links.ts";

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
	options: {
		url: { type: "string", default: "http://localhost:4321" },
		"stape-links": { type: "string", default: resolve(here, "..", "..", "design-handoff", "stape-tracker.csv") },
		"dry-run": { type: "boolean", default: false },
	},
});
const url = args.url!.replace(/\/$/, "");
const dryRun = args["dry-run"]!;
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
if (!/^https?:\/\/[^\s/]+$/.test(url)) die("--url must be an origin like https://example.com, with no path");
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url);
// Presence checks only: the values are never printed.
if (!isLocal && !process.env.EMDASH_TOKEN) die("EMDASH_TOKEN is not set (required for a non-local --url)");
if (!isLocal && !process.env.EMDASH_HEADERS) die("EMDASH_HEADERS is not set (required for a non-local --url)");

const SPONSORS = "sponsors";
const SPONSOR_LINKS = "sponsor_links";
const STAPE = "stape";
type Seed = { slug: string; name: string; logo: string | null; dark_box?: boolean; default_url: string; first_episode: number; last_episode: number | null; placement: string | null; format: string; segment_name: string | null };
const seeds = JSON.parse(readFileSync(resolve(here, "data", "sponsors.json"), "utf8")) as Seed[];

/** A logo file, with the size read from its PNG header. */
function logoFile(s: Seed): SourceMedia | null {
	if (!s.logo) return null;
	const path = resolve(here, "data", "sponsor-logos", s.logo);
	let bytes: Buffer;
	try {
		bytes = readFileSync(path);
	} catch {
		return die(`${s.name}'s logo ${path} is missing; nothing was written`);
	}
	if (bytes.length < 24 || bytes.toString("latin1", 1, 4) !== "PNG") die(`${s.name}'s logo ${s.logo} isn't a PNG; nothing was written`);
	return { storageKey: s.logo, filename: s.logo, mimeType: "image/png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), alt: s.name, contentHash: contentHash(bytes), path };
}
const logos = new Map(seeds.map((s) => [s.slug, logoFile(s)]));

let trackerCsv = "";
try {
	trackerCsv = readFileSync(args["stape-links"]!, "utf8");
} catch {
	die(`can't read the Stape tracker ${args["stape-links"]}; nothing was written. Pass its path with --stape-links.`);
}
const tracker = readStapeLinks(trackerCsv);
if (tracker.errors.length) die(`the Stape tracker has problems; nothing was written:\n  ${tracker.errors.join("\n  ")}`);

const siteRequire = createRequire(resolve(here, "..", "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor, parseHeadersFromEnv } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const client = new EmDashClient({
	baseUrl: url,
	...(isLocal ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

// ---------------------------------------------------------------------------
// The target: its model, what it has, and its episodes' dates

type Field = { slug: string; validation?: { relation?: string } };
async function fieldsOf(collection: string, wanted: string[]): Promise<Map<string, Field>> {
	const res = await client.requestRaw("GET", `/schema/collections/${collection}?includeFields=true`);
	if (res.status === 404) die(`there is no ${collection} collection; nothing was written. Run schema/2026-12-16-create-sponsors.sh first`);
	await client.assertOk(res);
	const fields = new Map(((await res.json()).data.item.fields as Field[]).map((f) => [f.slug, f]));
	for (const f of wanted) if (!fields.has(f)) die(`the ${collection} collection has no ${f} field; nothing was written. Run schema/2026-12-16-create-sponsors.sh first`);
	return fields;
}
await fieldsOf(SPONSORS, ["name", "logo", "dark_box", "default_url", "start_date", "end_date", "placement", "format", "segment_name"]);
const linkFields = await fieldsOf(SPONSOR_LINKS, ["episode", "sponsor", "url"]);

type Item = { id: string; slug: string; status: string; publishedAt: string | null; draftRevisionId?: string | null; data: Record<string, unknown> };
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
/** Ids of the entries whose reference points at this one, through one of sponsor_links' fields. */
async function pointingAt(collection: string, id: string, field: "episode" | "sponsor"): Promise<Set<string>> {
	const relation = linkFields.get(field)!.validation?.relation;
	if (!relation) die(`${SPONSOR_LINKS}.${field} has no relation; nothing was written`);
	const out = new Set<string>();
	let cursor: string | undefined;
	do {
		const q = new URLSearchParams({ limit: "100", ...(cursor ? { cursor } : {}) });
		const res = await client.request("GET", `/content/${collection}/${id}/references/${relation}/parents?${q}`);
		for (const p of res.parents ?? []) out.add(p.id);
		cursor = res.nextCursor ?? undefined;
	} while (cursor);
	return out;
}

const episodes = new Map<number, Item>();
for (const e of await listAll("/content/episodes")) if (typeof e.data.episode_number === "number") episodes.set(e.data.episode_number, e);

// Every date has to be known before anything is written.
const missing = [...new Set(seeds.flatMap((s) => [s.first_episode, ...(s.last_episode ? [s.last_episode] : [])]))].filter((n) => !episodes.get(n)?.publishedAt);
if (missing.length) die(`no publish date on ${url} for episode(s) ${missing.map((n) => `#${n}`).join(", ")}; nothing was written. Run import/transform.ts first`);
const dateOf = (n: number) => episodes.get(n)!.publishedAt!;
const day = (iso: string) => iso.slice(0, 10);

// ---------------------------------------------------------------------------
// Write what is missing

const count = { created: 0, finished: 0, "logo added": 0, "left alone": 0, skipped: 0 };
const media = new TargetLibrary(client, dryRun);
if ([...logos.values()].some(Boolean)) await media.load();
const imageId = (v: unknown) => (v as { id?: string } | null | undefined)?.id ?? null;
/** An image inserted from a URL in the admin has an address and no id: that is a logo too. */
const hasLogo = (i: Item) => Boolean(imageId(i.data.logo) || (i.data.logo as { src?: string } | null | undefined)?.src);
/**
 * Create and publish an entry, unless it is there already. An entry that was
 * never published, and isn't in the trash, is one that an interrupted run left
 * half done: it is published. Returns its id, or null if there is none.
 */
async function ensure(collection: string, slug: string, have: Item | undefined, inTrash: boolean, body: () => Record<string, unknown>, note: string): Promise<string | null> {
	const say = (action: string) => console.log(`${slug}: ${action}${note}`);
	const publish = (id: string) => client.request("POST", `/content/${collection}/${encodeURIComponent(id)}/publish`, {});
	if (have && have.slug === slug && have.status === "draft" && !have.publishedAt) {
		if (!dryRun) await publish(have.id);
		count.finished++;
		say(dryRun ? "would publish (a draft from an interrupted run)" : "published (a draft from an interrupted run)");
		return have.id;
	}
	if (have || inTrash) {
		count["left alone"]++;
		say(have ? `exists (${have.status}), left alone` : "in the trash, left alone");
		return have?.id ?? null;
	}
	count.created++;
	if (dryRun) {
		say("would create");
		return null;
	}
	const created = await client.request("POST", `/content/${collection}`, { slug, status: "draft", ...body() });
	await publish(created.item.id);
	// Read back what EmDash holds.
	const now = (await client.request("GET", `/content/${collection}/${encodeURIComponent(created.item.id)}`)).item as Item;
	const sent = (body() as { data: Record<string, unknown> }).data;
	// The content API gives a boolean as SQLite stores it (0/1).
	const same = (a: unknown, b: unknown, k: string) => (k === "logo" ? imageId(a) === imageId(b) : k === "dark_box" ? Boolean(a) === Boolean(b) : k.endsWith("_date") && a && b ? Date.parse(String(a)) === Date.parse(String(b)) : (a ?? null) === (b ?? null));
	const differ = Object.keys(sent).filter((k) => !same(now.data[k], sent[k], k));
	if (now.status !== "published" || differ.length) die(`${slug}: what EmDash stored differs from what was sent (${[...differ, now.status].join(", ")})`);
	say("created");
	return created.item.id;
}

const haveSponsors = await listAll(`/content/${SPONSORS}`);
const trashedSponsors = await listAll(`/content/${SPONSORS}/trash`);
const matches = (s: Seed) => (i: Item) => i.slug === s.slug || i.data?.name === s.name;
let stapeId: string | null = null;
let stapeGone = false;
for (const s of seeds) {
	const data = {
		name: s.name,
		default_url: s.default_url,
		start_date: dateOf(s.first_episode),
		...(s.last_episode ? { end_date: dateOf(s.last_episode) } : {}),
		...(s.placement ? { placement: s.placement } : {}),
		format: s.format,
		...(s.segment_name ? { segment_name: s.segment_name } : {}),
	};
	const inTrash = trashedSponsors.some(matches(s));
	const have = haveSponsors.find(matches(s));
	const logo = logos.get(s.slug);
	// The box goes with the logo file. Together they are all that an existing
	// sponsor is given, and only when it has no logo.
	const box = s.dark_box ? { dark_box: true } : {};
	if (logo && have?.status === "published" && !hasLogo(have)) {
		const path = `/content/${SPONSORS}/${encodeURIComponent(have.id)}`;
		const value = have.draftRevisionId ? null : imageFieldValue(await media.ensure(logo), s.name);
		// Read again just before writing: someone may be working on it in the admin.
		// `_rev` makes EmDash refuse the write if it changes after that.
		const fresh = await client.request("GET", path);
		const before = fresh.item as Item;
		if (!value || before.draftRevisionId || hasLogo(before)) console.log(`${s.slug}: logo not added, because the sponsor has changes that aren't published, or just got a logo. Publish or discard them in the admin, then rerun`);
		else {
			if (!dryRun) {
				await client.request("PUT", path, { data: { logo: value, ...box }, _rev: fresh._rev });
				await client.request("POST", `${path}/publish`, {});
				const now = (await client.request("GET", path)).item as Item;
				const differ = Object.keys(before.data).filter((k) => k !== "logo" && !(k in box) && JSON.stringify(now.data[k] ?? null) !== JSON.stringify(before.data[k] ?? null));
				if (now.status !== "published" || imageId(now.data.logo) !== value.id || Boolean(now.data.dark_box) !== Boolean(s.dark_box ?? before.data.dark_box) || differ.length) die(`${s.slug}: after adding the logo, EmDash holds something else (${[...differ, now.status].join(", ")})`);
			}
			count["logo added"]++;
			console.log(`${s.slug}: ${dryRun ? "would add" : "added"} its logo ${s.logo}${s.dark_box ? " and its dark box" : ""}; its other fields are left alone`);
			if (s.slug === STAPE) stapeId = have.id;
			continue;
		}
	}
	const creating = !have && !inTrash;
	if (logo && creating) Object.assign(data, { logo: imageFieldValue(await media.ensure(logo), s.name), ...box });
	const id = await ensure(SPONSORS, s.slug, have, inTrash, () => ({ data }), ` · #${s.first_episode} to ${s.last_episode ? `#${s.last_episode}` : "now"}, ${day(data.start_date)} to ${data.end_date ? day(data.end_date) : "(none)"}`);
	if (s.slug === STAPE) {
		stapeId = id;
		stapeGone = !have && inTrash;
	}
}

const haveLinks = await listAll(`/content/${SPONSOR_LINKS}`);
const trashedLinks = await listAll(`/content/${SPONSOR_LINKS}/trash`);
const ofStape = stapeId ? await pointingAt(SPONSORS, stapeId, "sponsor") : new Set<string>();
for (const [number, link] of [...tracker.links].sort((a, b) => a[0] - b[0])) {
	const episode = episodes.get(number);
	if (!episode || stapeGone) {
		count.skipped++;
		console.log(`#${number}: skipped, ${stapeGone ? "Stape is in the trash" : `there is no such episode on ${url} yet`}`);
		continue;
	}
	const slug = `${episode.slug}--sponsor-${STAPE}`;
	// Also one an editor made by hand, whatever its slug.
	const ofEpisode = ofStape.size ? await pointingAt("episodes", episode.id, "episode") : new Set<string>();
	const have = haveLinks.find((i) => i.slug === slug) ?? haveLinks.find((i) => ofStape.has(i.id) && ofEpisode.has(i.id));
	await ensure(SPONSOR_LINKS, slug, have, trashedLinks.some((i) => i.slug === slug), () => ({ data: { url: link }, references: { episode: [episode.id], sponsor: [stapeId] } }), ` · #${number} ${link}`);
}
if (media.uploads.length) console.log(`media: ${media.uploads.map((u) => `${u.filename} ${u.action}`).join(", ")}`);
const noLogo = seeds.filter((s) => !s.logo).map((s) => s.name);
if (noLogo.length) console.log(`no logo file in sponsors.json, so the site shows the name unless the admin has one: ${noLogo.join(", ")}`);
console.log(`${dryRun ? "dry run, nothing written: " : ""}${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(", ")}`);
