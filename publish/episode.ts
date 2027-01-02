// Publish one episode from its bundle (#11; decision 0005).
//
//   node publish/episode.ts <bundle-folder> --site staging --dry-run
//   node publish/episode.ts <bundle-folder> --site staging
//   node publish/episode.ts <bundle-folder> --site production [--draft] [--at <ISO time>] [--force <what>]... [--reschedule]
//   node publish/episode.ts <bundle-folder> --site local [--url http://localhost:4321]
//
// The bundle (publish/README.md) is the runbook's working copy; EmDash is the
// episode's final home. The script writes it through EmDash's content API:
// the episode, its hosts, guests and topics, its Last Calls and links (every link with
// its Episode set, a Last Call's links too), and its sponsor links. Then it runs
// the completeness check (lib/check.ts) on what the site holds. All pass: the
// episode is scheduled for 1:05 AM Eastern on its release date. Any fail: it
// stays a draft and the check lists what is missing, except that an episode Tim
// scheduled in the admin stays scheduled, and the run ends with the failures in
// a banner and exit code 1 (Tim, Dec 20). --draft keeps it a draft whatever the
// check says. Last, it copies the episode columns of the admin's lists onto those
// links and Last Calls, by SQL (lib/episode-columns.ts).
//
// It works in stages. A key the bundle leaves out is left as it is on the site,
// so an early run can create a shell (number, working title, release date,
// guests, sponsors) and a later one fill in the rest. Admin edits are never
// overwritten: the write record (lib/record.ts) holds what the script last
// wrote, field by field and record by record, and anything changed in the admin
// since is kept (bundle unchanged) or left alone and listed (bundle changed
// too: --force <field|hosts|guests|topics|links|last_calls|sponsor_links> overwrites).
//
// Limits (decision 0005): it only creates episodes, or updates the one its own
// record names; it never deletes anything (a record the bundle no longer lists
// is listed for removal in the admin, and the check fails until it's gone); it
// never touches pages; it takes a restore point first; only Tim runs it (on
// production it asks him to type a confirmation, so it needs a terminal).
//
// Credentials come from the macOS keychain (docs/credentials.md) straight into
// memory, never printed: the content and media token, staging's Access service
// token, and the Cloudflare token for the restore point.

import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { BundleError, htmlBlocks, readBundle, releaseInstant, slugify, transcriptBlocks, type Bundle, type BundleLink } from "./lib/bundle.ts";
import { completeness, type Facts } from "./lib/check.ts";
import { changed, readEntries, writeCopies } from "./lib/episode-columns.ts";
import { decide, hash, recordKey, type Child, type WriteRecord } from "./lib/record.ts";
import { d1Ids, d1Run, localRun, restorePointOf, storeOver, TABLE, type RecordStore, type Run } from "./lib/store.ts";
import { isHostName, loadCorrections } from "../import/lib/guests.ts";
import { contentHash, imageFieldValue, mediaIdentity, TargetLibrary } from "../import/lib/media.ts";
import { withoutKeys } from "../import/lib/pt-keys.ts";
import { EPISODE_HOSTS } from "../site/src/utils/episode-hosts.ts";
import { covers } from "../site/src/utils/sponsor-rules.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "..");
const EPISODES = "episodes";
const LINKS = "links";
const LAST_CALLS = "last_calls";
const SPONSORS = "sponsors";
const SPONSOR_LINKS = "sponsor_links";
const SITE_TZ = "America/New_York";

const SITES = {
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
const FORCEABLE = ["slug", "title", "episode_number", "audio_url", "show_notes", "photo_credit", "transcript", "featured_image", "seo.description", "hosts", "guests", "topics", "links", "last_calls", "sponsor_links"];

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		site: { type: "string" },
		url: { type: "string" },
		"dry-run": { type: "boolean", default: false },
		draft: { type: "boolean", default: false },
		at: { type: "string" },
		force: { type: "string", multiple: true, default: [] },
		reschedule: { type: "boolean", default: false },
	},
});
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const dry = Boolean(args["dry-run"]);
if (positionals.length !== 1) die("usage: node publish/episode.ts <bundle-folder> --site local|staging|production [--dry-run]");
if (!args.site || !Object.hasOwn(SITES, args.site)) die("--site must be local, staging or production");
const siteName = args.site as keyof typeof SITES;
const site = SITES[siteName];
if (args.url && siteName !== "local") die("--url is only for --site local");
const url = (args.url ?? site.url).replace(/\/$/, "");
if (siteName === "local" && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url)) die("--url must be a localhost address");
const force = new Set(args.force);
for (const f of force) if (!FORCEABLE.includes(f)) die(`--force ${f}: can be one of ${FORCEABLE.join(", ")}`);
let at: string | null = null;
if (args.at && args.at !== "default") {
	const t = Date.parse(args.at);
	if (!/(Z|[+-]\d{2}:\d{2})$/.test(args.at) || Number.isNaN(t)) die("--at must be an ISO time with its zone, like 2026-12-30T06:05:00Z, or default");
	at = new Date(t).toISOString();
}
// "Only Tim runs it": on production, a person types the confirmation.
if (siteName === "production" && !dry && !(process.stdin.isTTY && process.stdout.isTTY)) die("on production this runs only from a terminal, where Tim confirms it (try --dry-run)");

// ---------------------------------------------------------------------------
// The bundle: read and convert everything before touching the site.

let bundle: Bundle;
let blocks: { show_notes?: unknown[]; photo_credit?: unknown[]; transcript?: unknown[] } = {};
try {
	bundle = readBundle(positionals[0]);
	const m = bundle.manifest;
	if (m.show_notes_html !== undefined) blocks.show_notes = htmlBlocks(m.show_notes_html, "show_notes_html", "n");
	if (m.photo_credit_html !== undefined) blocks.photo_credit = htmlBlocks(m.photo_credit_html, "photo_credit_html", "c");
	if (bundle.transcript !== null) blocks.transcript = transcriptBlocks(bundle.transcript);
} catch (e) {
	if (e instanceof BundleError) die(`${positionals[0]}: ${e.message}`);
	throw e;
}
const m = bundle!.manifest;

const keychain = (service: string): string => {
	try {
		const v = execFileSync("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
		if (!v) throw new Error();
		return v;
	} catch {
		return die(`the keychain has no ${service} (docs/credentials.md)`);
	}
};
// The write record: what this script last wrote for the episode on this site, in
// the site's D1 database (lib/store.ts, table publish_records; Tim, Dec 20). A
// numbered episode's is found by its number. A bonus episode's is keyed by its
// slug, which may change until it goes live, so it is also looked for by its
// bundle folder (and then moved to the new slug's key).
const siteDir = resolve(repo, "site");
let run!: Run;
if (site.d1) {
	try {
		const { accountId, databaseId } = d1Ids(siteDir, site.d1);
		run = d1Run(accountId, databaseId, site.d1, keychain(site.cloudflare!));
	} catch (e: any) {
		die(e.message);
	}
} else run = localRun(siteDir, "aph-site-staging");
const store: RecordStore = storeOver(run, `${site.d1 ? `D1 ${site.d1}` : "local D1 aph-site-staging"}, table ${TABLE}`);
const recKey = recordKey(m.episode_number, m.slug);
let oldRecKey: string | null = null;
let before: WriteRecord | null = null;
try {
	before = await store.get(recKey);
	if (!before && m.episode_number === null) {
		for (const other of await store.list("bonus-")) {
			if (other.record.bundleDir !== bundle!.dir) continue;
			before = other.record;
			oldRecKey = other.key;
			console.log(`write record: ${other.key} (made from this folder; its slug was ${other.record.slug})`);
			break;
		}
	}
} catch (e: any) {
	die(`can't read the write records (${store.where}): ${e.message}. Run schema/2026-12-20-create-publish-records.sh on it first? Nothing was written`);
}

// A time set with --at is kept for later runs, until --at default.
if (!args.at && before?.at) at = before.at;
const releaseAt = at ?? releaseInstant(m.release_date);
const label = m.episode_number === null ? m.title : `#${m.episode_number}`;
const atNote = !at ? ", 1:05 AM Eastern" : args.at ? ", from --at" : ", from an earlier --at (--at default for 1:05 AM Eastern)";
console.log(`bundle: ${bundle!.dir}\n  ${label} "${m.title}", release ${m.release_date} (goes live ${releaseAt}${atNote})`);

// ---------------------------------------------------------------------------
// The site

const siteRequire = createRequire(resolve(repo, "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const headers: Record<string, string> = site.access ? { "CF-Access-Client-Id": keychain(site.access[0]), "CF-Access-Client-Secret": keychain(site.access[1]) } : {};
const client = new EmDashClient({
	baseUrl: url,
	...(site.token ? { token: keychain(site.token) } : { devBypass: true }),
	interceptors: [customHeadersInterceptor(headers)],
});

type Item = {
	id: string;
	slug: string;
	status: "draft" | "scheduled" | "published";
	data: Record<string, any>;
	publishedAt: string | null;
	scheduledAt: string | null;
	draftRevisionId?: string | null;
	liveRevisionId?: string | null;
	deletedAt?: string | null;
	seo?: { description?: string | null };
	_rev?: string;
};
async function getItem(collection: string, id: string): Promise<Item | null> {
	const res = await client.requestRaw("GET", `/content/${collection}/${encodeURIComponent(id)}`);
	if (res.status === 404) return null;
	if (!res.ok) await client.assertOk(res);
	const json = (await res.json()).data;
	return { ...json.item, _rev: json._rev };
}
/** Ids of the entries whose reference points at this one, through a relation. */
async function pointingAt(collection: string, id: string, relation: string): Promise<Set<string>> {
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
// A record in the trash keeps its slug, so making it again under that slug fails:
// it is restored instead (as a draft), then updated and published.
const trashCache = new Map<string, Map<string, Item>>();
/** The trashed entry with this slug or id, if any. */
async function trashed(collection: string, slugOrId: string): Promise<Item | null> {
	if (!trashCache.has(collection)) {
		const found = new Map<string, Item>();
		for (let cursor: string | undefined; ; ) {
			const page = await client.request("GET", `/content/${collection}/trash?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
			for (const it of page.items as Item[]) found.set(it.slug, it).set(it.id, it);
			cursor = page.nextCursor ?? undefined;
			if (!cursor) break;
		}
		trashCache.set(collection, found);
	}
	return trashCache.get(collection)!.get(slugOrId) ?? null;
}

/** The slug an entry will have: a slug changed before it was published is held in its draft revision until then. */
async function slugOf(item: Item): Promise<string> {
	if (!item.draftRevisionId) return item.slug;
	const res = await client.requestRaw("GET", `/revisions/${encodeURIComponent(item.draftRevisionId)}`);
	if (!res.ok) die(`couldn't read ${item.slug}'s draft revision (HTTP ${res.status}), so can't tell its slug; nothing was written`);
	const body = await res.json();
	const staged = (body?.data?.item ?? body?.data)?.data?._slug;
	return typeof staged === "string" ? staged : item.slug;
}
/** A live entry with saved changes not yet published (EmDash's "hasChanges"). */
const pending = (item: Item) => !!item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId;
async function publish(collection: string, item: Item, publishedAt?: string | null) {
	if (item.status !== "published" || pending(item)) await client.request("POST", `/content/${collection}/${encodeURIComponent(item.id)}/publish`, publishedAt ? { publishedAt } : {});
}

// Preflight: stop before writing unless the site has every field this writes.
type Field = { slug: string; type: string; validation?: { relation?: string; targetCollection?: string; options?: string[] } };
async function fields(collection: string, need: string[]): Promise<{ fields: Map<string, Field>; hasSeo: boolean }> {
	const res = await client.requestRaw("GET", `/schema/collections/${collection}?includeFields=true`);
	if (!(res.headers.get("content-type") ?? "").includes("json")) die(`${url} answered HTTP ${res.status}, not the EmDash API (Access headers, or the site is down)`);
	const body = await res.json().catch(() => null);
	if (!res.ok) die(`reading the ${collection} schema: HTTP ${res.status} ${body?.error?.code ?? ""} ${body?.error?.message ?? ""} (the token needs schema:read)`);
	const col = body?.data?.item ?? body?.item;
	const map = new Map<string, Field>((col?.fields ?? []).map((f: Field) => [f.slug, f]));
	const missing = need.filter((f) => !map.has(f));
	if (missing.length) die(`${url}: ${collection} has no field(s) ${missing.join(", ")}; nothing was written${missing.some((f) => ["episode_label", "episode_date", "link_titles"].includes(f)) ? ". Run schema/2026-12-22-episode-columns.sh on it first (on production: npm run deploy:production)" : ""}`);
	return { fields: map, hasSeo: col?.hasSeo === true };
}
const ep = await fields(EPISODES, ["title", "episode_number", "audio_url", "show_notes", "featured_image", "photo_credit", "transcript_source", "transcript", "legacy_path"]);
for (const f of ["show_notes", "photo_credit", "transcript"]) if (ep.fields.get(f)!.type !== "portableText") die(`${url}: episodes.${f} is not rich text; nothing was written`);
if (!ep.hasSeo) die(`${url}: episodes has SEO turned off; nothing was written`);
const lf = (await fields(LINKS, ["episode", "label", "url", "kind", "position", "last_call", "last_status", "archive_url", "last_checked", "episode_label", "episode_date"])).fields;
const cf = (await fields(LAST_CALLS, ["episode", "giver_role", "giver_name", "description", "timestamp", "episode_label", "episode_date", "link_titles"])).fields;
const sf = (await fields(SPONSOR_LINKS, ["episode", "sponsor", "url"])).fields;
const rel = {
	linkEpisode: lf.get("episode")!.validation?.relation ?? die("links.episode has no relation"),
	linkLastCall: lf.get("last_call")!.validation?.relation ?? die("links.last_call has no relation"),
	lastCallEpisode: cf.get("episode")!.validation?.relation ?? die("last_calls.episode has no relation"),
	sponsorLinkEpisode: sf.get("episode")!.validation?.relation ?? die("sponsor_links.episode has no relation"),
	sponsorLinkSponsor: sf.get("sponsor")!.validation?.relation ?? die("sponsor_links.sponsor has no relation"),
};
const kinds = new Set(lf.get("kind")!.validation?.options ?? []);
for (const l of [...(m.links ?? []), ...(m.last_calls ?? []).flatMap((c) => c.links)]) if (l.kind && !kinds.has(l.kind)) die(`${url}: links.kind has no choice ${l.kind}`);
const taxonomies = (await client.taxonomies()) as { name: string; collections?: string[] }[];
const termsOf = async (name: string) => {
	if (!taxonomies.some((t) => t.name === name && t.collections?.includes(EPISODES))) return null;
	return (await client.terms(name, { includeCounts: false })).items as { id: string; slug: string; label: string }[];
};
type Term = { id: string; slug: string; label: string };
/** The term a bundle names, by name or slug. */
const findTerm = (terms: Term[], name: string) => terms.find((t) => t.slug === slugify(name) || t.label.toLowerCase() === name.trim().toLowerCase());
const topicTerms = await termsOf("topics");
const guestTerms = await termsOf("guests");
const hostTerms = await termsOf(EPISODE_HOSTS);
if (m.topics?.length) {
	if (!topicTerms) die(`${url}: there is no topics taxonomy; nothing was written`);
	const unknown = m.topics.filter((s) => !topicTerms.some((t) => t.slug === s));
	if (unknown.length) die(`topics ${unknown.join(", ")} are not among the site's topics (${topicTerms.map((t) => t.slug).join(", ")})`);
}
// Hosts are picked from the site's list, never added to it: a new host is rare, and a misspelled one would be a second host.
if (m.hosts?.length) {
	if (!hostTerms) die(`${url}: there is no ${EPISODE_HOSTS} taxonomy (schema/2026-12-31-create-episode-hosts-taxonomy.sh); nothing was written`);
	const unknown = m.hosts.filter((h) => !findTerm(hostTerms, h));
	if (unknown.length) die(`hosts ${unknown.join(", ")} are not among the site's hosts (${hostTerms.map((t) => t.label).join(", ")}). A new host is added in the admin first (docs/production.md, "Hosts: when one joins or leaves"); nothing was written`);
}
// Hosts are never guests, pre-host episodes included (Tim, Dec 20): the site's hosts and import/data/guests.json's.
if (m.guests?.length || m.last_calls?.length) {
	const hosts = loadCorrections().hosts;
	for await (const h of client.listAll("hosts", { limit: 100 })) hosts.push({ slug: (h as Item).slug, names: [String((h as Item).data?.name ?? "")].filter(Boolean) });
	const asGuests = (m.guests ?? []).filter((g) => isHostName(g, hosts));
	if (asGuests.length) die(`${asGuests.join(", ")}: a host, never a guest (Tim, Dec 20); take them out of "guests". Nothing was written`);
	const asGuestGivers = (m.last_calls ?? []).filter((c) => c.giver_role === "guest" && isHostName(c.giver_name, hosts)).map((c) => c.giver_name);
	if (asGuestGivers.length) die(`${asGuestGivers.join(", ")}: a host, so their Last Call's giver_role is "host" (Tim, Dec 20). Nothing was written`);
}
if (m.guests?.length && !guestTerms) die(`${url}: there is no guests taxonomy (schema/2026-12-19-create-guests-taxonomy.sh); nothing was written`);
const sponsors = new Map<string, Item>();
for await (const it of client.listAll(SPONSORS, { limit: 100 })) sponsors.set((it as Item).slug, it as Item);
for (const s of m.sponsors ?? []) if (!sponsors.has(s.sponsor)) die(`sponsor "${s.sponsor}" doesn't exist on ${url} (sponsors: ${[...sponsors.keys()].join(", ")}); nothing was written`);
console.log(`preflight: ${url} has the fields, relations and taxonomies this writes`);

// ---------------------------------------------------------------------------
// Whose episode: the record's, or a new one.

let entry: Item | null = null;
let entrySlug: string | null = null;
if (before) {
	entry = await getItem(EPISODES, before.entryId);
	if (!entry || entry.deletedAt) die(`the write record ${recKey} (${store.where}) names episode ${before.entryId}, which is gone from ${url} (moved to the trash?). Nothing was written; the script doesn't make it again`);
	if (entry.data.legacy_path || (entry.data.transcript_source && entry.data.transcript_source !== "runbook")) die(`${entry.slug} is an imported episode, not one this script made; nothing was written`);
	if (entry.status === "published" && pending(entry)) die(`${entry.slug} is live and has admin changes that are saved but not published; publish or discard them in the admin first. Nothing was written`);
	entrySlug = await slugOf(entry);
} else {
	for await (const it of client.listAll(EPISODES, { limit: 100 })) {
		const x = it as Item;
		if (x.slug === m.slug || (m.episode_number !== null && x.data?.episode_number === m.episode_number))
			die(`${url} already has ${x.slug}${x.data?.episode_number ? ` (#${x.data.episode_number})` : ""}, and ${store.where} has no record (${recKey}) of making it: the script only updates episodes it created. Nothing was written`);
		if (m.episode_number === null && String(x.data?.title ?? "").trim().toLowerCase() === m.title.trim().toLowerCase())
			die(`${url} already has an episode titled "${m.title}" (${x.slug}). If this bundle is that bonus episode under a renamed folder, rename the folder back; nothing was written`);
	}
	if (await trashed(EPISODES, m.slug)) die(`an episode with the slug ${m.slug} is in the trash on ${url}; restore it or empty it from the trash in the admin first. Nothing was written`);
	// A bonus episode is found by its folder: one renamed along with its slug would be made twice.
	if (m.episode_number === null) {
		for (const { key: f, record: other } of await store.list("bonus-")) {
			// Its folder is still there: a different bonus episode, not this one renamed.
			if (other.bundleDir && existsSync(join(other.bundleDir, "episode.json"))) continue;
			const it = await getItem(EPISODES, other.entryId);
			if (it && !it.deletedAt && it.status !== "published")
				die(`${f} names the bonus episode ${await slugOf(it)}, not live yet, made from ${other.bundleDir ?? "another folder"}, which is gone. If this bundle is that episode, move it back to that folder (keep the folder name when the slug changes); if not, publish or trash that one first. Nothing was written`);
		}
	}
}
console.log(before ? `episode: ${entrySlug} (${entry!.status}), from the write record` : "episode: new");

// ---------------------------------------------------------------------------
// What the episode's fields should be, and what to do with each.

// The image is planned without uploading: a new one goes up only after the
// confirmation and the restore point, and only if the field will be written.
const imageSource = bundle!.image && {
	storageKey: "",
	filename: `${m.slug}.${bundle!.image.name.split(".").pop()}`,
	mimeType: bundle!.image.mimeType,
	width: bundle!.image.width,
	height: bundle!.image.height,
	alt: m.image_alt!.trim(),
	contentHash: contentHash(bundle!.image.bytes),
	path: join(bundle!.dir, bundle!.image.name),
};
let featured: unknown;
let imageToUpload = false;
if (imageSource) {
	const planned = new TargetLibrary(client, true);
	await planned.load();
	featured = imageFieldValue(await planned.ensure(imageSource), m.image_alt!.trim());
	imageToUpload = planned.uploads.length > 0;
}
const wanted: Record<string, unknown> = {
	title: m.title.trim(),
	episode_number: m.episode_number,
	...(m.audio_url !== undefined ? { audio_url: m.audio_url } : {}),
	...blocks,
	...(featured ? { featured_image: featured } : {}),
};
const wantedSeo = m.seo_description !== undefined ? m.seo_description.trim() : undefined;
const norm = (k: string, v: unknown) => (k === "featured_image" ? mediaIdentity(v ?? null) : Array.isArray(v) ? withoutKeys(v) : v === "" ? null : (v ?? null));
const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);

type Plan = { key: string; decision: ReturnType<typeof decide> };
const plan: Plan[] = [];
const siteValue = (k: string) => (k === "seo.description" ? (entry?.seo?.description ?? null) : entry?.data?.[k]);
const keys = [...Object.keys(wanted), ...(wantedSeo !== undefined ? ["seo.description"] : [])];
for (const k of keys) {
	const want = k === "seo.description" ? wantedSeo : wanted[k];
	const have = siteValue(k);
	let d = entry ? decide(before?.fields[k], hash(norm(k, want)), hash(norm(k, have)), isEmpty(have)) : "write";
	if ((d === "conflict" || d === "kept") && force.has(k)) d = "write";
	plan.push({ key: k, decision: d });
}
const writes = plan.filter((p) => p.decision === "write").map((p) => p.key);
// The slug is handled like a field: one changed in the admin is kept.
let slugDecision: ReturnType<typeof decide> = "unchanged";
if (entry) {
	slugDecision = decide(hash(before!.slug), hash(m.slug), hash(entrySlug), false);
	if ((slugDecision === "conflict" || slugDecision === "kept") && force.has("slug")) slugDecision = "write";
	if (slugDecision === "write" && entry.status === "published") die(`${entrySlug} is live: changing its slug would change its address. Do that by hand in the admin; nothing was written`);
}
const slugChange = slugDecision === "write";
const conflicts: string[] = plan.filter((p) => p.decision === "conflict").map((p) => `${p.key}: edited in the admin AND changed in the bundle; left alone (--force ${p.key})`);
if (slugDecision === "conflict") conflicts.push(`slug: ${entrySlug} in the admin, ${m.slug} in the bundle; left alone (--force slug)`);
if (slugDecision === "kept") console.log(`  slug: ${entrySlug}, edited in the admin, kept (the bundle hasn't changed)`);
for (const p of plan) if (p.decision !== "unchanged") console.log(`  ${p.key}: ${p.decision === "write" ? (dry ? "would write" : "write") : p.decision === "kept" ? "edited in the admin, kept (the bundle hasn't changed)" : "edited in the admin AND changed in the bundle: left alone (--force " + p.key + " to overwrite)"}`);
if (slugChange) console.log(`  slug: ${entrySlug} → ${m.slug}${entry!.status === "published" ? "" : " (it takes effect when the episode is published)"}`);

// ---------------------------------------------------------------------------
// Before writing: a restore point, and on production Tim's confirmation.

if (!dry && siteName === "production") {
	const lastCalls = (m.last_calls ?? []).map((c) => `${c.giver_name} (${c.giver_role}${c.timestamp ? `, ${c.timestamp}` : ""}): ${c.links.map((l) => l.label).join("; ") || "no links"}`);
	console.log(`\nAbout to write ${label} to ${url}.${lastCalls.length ? `\nLast Calls:\n  ${lastCalls.join("\n  ")}` : ""}`);
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const typed = (await rl.question(`Type "publish ${m.episode_number ?? m.slug}" to go on: `)).trim();
	rl.close();
	if (typed !== `publish ${m.episode_number ?? m.slug}`) die("not confirmed; nothing was written");
}
let restorePoint: string | null = null;
if (!dry && site.d1) {
	restorePoint = restorePointOf(siteDir, site.d1, keychain(site.cloudflare!));
	if (!restorePoint) die(`couldn't take a restore point for ${site.d1} (wrangler d1 time-travel info); nothing was written`);
	console.log(`restore point: ${restorePoint}\n  to undo: npx wrangler d1 time-travel restore ${site.d1} --bookmark=${restorePoint} (from site/; files uploaded since stay in R2)`);
}

if (!dry && imageSource && imageToUpload && writes.includes("featured_image")) {
	const media = new TargetLibrary(client, false);
	await media.load();
	featured = imageFieldValue(await media.ensure(imageSource), m.image_alt!.trim());
	wanted.featured_image = featured;
	console.log(`  image: ${media.uploads.map((u) => `${u.filename} ${u.action}`).join(", ")}`);
}

const now = new Date().toISOString();
const record: WriteRecord = before ?? {
	format: 1,
	site: url,
	entryId: "",
	slug: m.slug,
	episodeNumber: m.episode_number,
	createdAt: now,
	status: "draft",
	scheduledAt: null,
	fields: {},
	terms: {},
	links: {},
	lastCalls: {},
	sponsorLinks: {},
	runs: [],
};
record.bundleDir = bundle!.dir;
record.at = at;
/** What this run created, for the message if the record can't be saved. */
const madeThisRun: string[] = [];
async function save() {
	if (dry) return;
	try {
		// A bonus episode's record follows its slug.
		if (oldRecKey && oldRecKey !== recKey) {
			await store.rename(oldRecKey, recKey);
			oldRecKey = null;
		}
		await store.put(recKey, record);
		madeThisRun.length = 0; // the record names them now
	} catch (e: any) {
		const them = madeThisRun.length === 1 ? "it" : "them";
		const rollback = restorePoint
			? `Either roll back (npx wrangler d1 time-travel restore ${site.d1} --bookmark=${restorePoint}, from site/; that also undoes anything else saved to the site since, such as a topic proposal), or `
			: "";
		const made = madeThisRun.length
			? `\nThis run created ${madeThisRun.join(", ")}, which the record doesn't name yet, so a rerun would refuse or trip over ${them}. ${rollback}${rollback ? "m" : "M"}ove ${them} to the trash in the admin and empty the trash; then rerun.`
			: "\nEverything this run created is in the record: rerun once D1 answers.";
		die(`couldn't save the write record ${recKey} (${store.where}): ${e.message}${made}`);
	}
}

// ---------------------------------------------------------------------------
// A scheduled episode comes off the schedule before anything is written, so a
// run that stops partway can't leave half an update to go live at 1:05. The
// status step at the end schedules it again.

let startStatus = entry?.status ?? null;
let startScheduledAt = entry?.scheduledAt ?? null;
let tookOffSchedule = false;
let finished = false;
// The last run stopped partway after taking it off the schedule: carry on from there.
if (before?.interrupted && entry?.status === "draft") {
	startStatus = "scheduled";
	startScheduledAt = before.interrupted.scheduledAt;
	tookOffSchedule = true;
	console.log(`  an earlier run took it off the schedule (it was scheduled for ${startScheduledAt})`);
}
async function beforeWrite() {
	if (dry || tookOffSchedule || !entry || entry.status !== "scheduled") return;
	record.interrupted = { scheduledAt: startScheduledAt! };
	await save();
	await client.request("DELETE", `/content/${EPISODES}/${encodeURIComponent(entry.id)}/schedule`);
	tookOffSchedule = true;
	entry = (await getItem(EPISODES, entry.id))!;
	console.log(`  taken off the schedule while writing (it was scheduled for ${startScheduledAt})`);
}
process.on("SIGINT", () => process.exit(130));
process.on("exit", () => {
	if (tookOffSchedule && !finished) console.error(`\nStopped partway: ${label} was taken off the schedule before writing and is a draft now. Fix the error and run it again.`);
});

// ---------------------------------------------------------------------------
// The episode

const pick = (o: Record<string, unknown>, ks: string[]) => Object.fromEntries(ks.filter((k) => k in o).map((k) => [k, o[k]]));
const dataWrites = pick(wanted, writes);
const seoWrite = writes.includes("seo.description") ? { seo: { description: wantedSeo || null } } : {};
if (!dry) {
	if (!entry) {
		const created = await client.request("POST", `/content/${EPISODES}`, { slug: m.slug, status: "draft", data: { ...dataWrites, transcript_source: "runbook" }, ...seoWrite });
		entry = { ...created.item, _rev: created._rev } as Item;
		record.entryId = entry.id;
		madeThisRun.push(`episode ${m.slug} (${entry.id})`);
		console.log(`created ${m.slug} as a draft`);
	} else if (writes.length || slugChange) {
		await beforeWrite();
		const updated = await client.request("PUT", `/content/${EPISODES}/${encodeURIComponent(entry.id)}`, {
			data: dataWrites,
			...seoWrite,
			...(slugChange ? { slug: m.slug } : {}),
			_rev: entry._rev,
		});
		const wasLive = entry.status === "published";
		entry = { ...updated.item, _rev: updated._rev } as Item;
		// A live episode is published again with the date it went live on (decision 0004).
		if (wasLive) await publish(EPISODES, entry, entry.publishedAt);
		console.log(`updated ${writes.join(", ") || "the slug"}`);
	}
	for (const k of writes) record.fields[k] = hash(norm(k, k === "seo.description" ? wantedSeo : wanted[k]));
	for (const p of plan) if (p.decision === "unchanged") record.fields[p.key] = hash(norm(p.key, k(p.key)));
	if (slugChange || slugDecision === "unchanged") record.slug = m.slug;
	await save();
}
function k(key: string) {
	return key === "seo.description" ? wantedSeo : wanted[key];
}
const epId = entry?.id ?? "";

// ---------------------------------------------------------------------------
// Hosts, guests and topics: the bundle's, plus any the admin added; one the script put
// there earlier and the bundle dropped is taken off.

const notes: string[] = [];
async function syncTerms(name: "hosts" | "guests" | "topics", want: string[] | undefined, terms: { id: string; slug: string; label: string }[] | null) {
	if (want === undefined || !terms) return;
	const taxonomy = name === "hosts" ? EPISODE_HOSTS : name;
	let slugs = want;
	if (name === "hosts") slugs = [...new Set(want.map((h) => findTerm(terms, h)!.slug))];
	if (name === "guests") {
		slugs = [];
		for (const name of want) {
			const found = findTerm(terms, name);
			if (found) {
				slugs.push(found.slug);
				continue;
			}
			const slug = slugify(name);
			slugs.push(slug);
			if (dry) {
				console.log(`  guest ${name}: would be added to the guests list`);
				continue;
			}
			const out = await client.request("POST", `/taxonomies/guests/terms`, { slug, label: name.trim() });
			terms.push({ id: (out.term ?? out).id, slug, label: name.trim() });
			console.log(`  guest ${name}: added to the guests list`);
		}
	}
	const path = `/content/${EPISODES}/${encodeURIComponent(epId)}/terms/${taxonomy}`;
	const have: { id: string; slug: string }[] = epId ? (await client.request("GET", path)).terms : [];
	const mine = record.terms[taxonomy] ?? [];
	const dropped = force.has(name) ? have.map((t) => t.slug).filter((s) => !slugs.includes(s)) : mine.filter((s) => !slugs.includes(s));
	const next = [...new Set([...have.map((t) => t.slug).filter((s) => !dropped.includes(s)), ...slugs])];
	const admin = have.map((t) => t.slug).filter((s) => !mine.includes(s) && !slugs.includes(s));
	if (admin.length) notes.push(`${name} added in the admin, kept: ${admin.join(", ")}`);
	const same = next.length === have.length && next.every((s) => have.some((t) => t.slug === s));
	if (!same) {
		console.log(`  ${name}: ${dry ? "would set" : "set"} ${next.join(", ") || "(none)"}`);
		if (!dry) await beforeWrite();
		if (!dry) await client.request("POST", path, { termIds: next.map((s) => terms.find((t) => t.slug === s)!.id), expected: have.map((t) => t.id) });
	}
	record.terms[taxonomy] = slugs;
}
await syncTerms("hosts", m.hosts, hostTerms);
// Not a failed check: it holds nothing up, but without hosts the episode isn't in the site's host filter (#93).
if (hostTerms && !m.hosts?.length && !(epId && (await client.request("GET", `/content/${EPISODES}/${encodeURIComponent(epId)}/terms/${EPISODE_HOSTS}`)).terms.length))
	notes.push('no hosts set, so the host filter on /episodes/ won\'t find it: add "hosts" to the bundle, or tick them in the admin');
await syncTerms("guests", m.guests, guestTerms);
await syncTerms("topics", m.topics, topicTerms);
await save();

// ---------------------------------------------------------------------------
// Last Calls, links and sponsor links: records the script made, matched through
// its record, each with its Episode set.

type Want = { key: string; collection: string; slug: string; data: Record<string, unknown>; refs: Record<string, string | null> };
const stale: string[] = [];

/** What a child record holds now, in the shape it is compared in: its fields (absent ones as null) and what its references point at. */
function childState(w: Want, item: Item, refs: Record<string, string | null>): string {
	return hash({ data: Object.fromEntries(Object.keys(w.data).map((k) => [k, item.data?.[k] ?? null])), refs });
}

async function syncChildren(kind: "lastCalls" | "links" | "sponsorLinks", collection: string, forceName: string, list: Want[], actual: (w: Want, id: string, fresh?: boolean) => Promise<Record<string, string | null>>, refsBody: (w: Want) => Record<string, string[]>) {
	const book: Record<string, Child> = record[kind];
	const ids = new Map<string, string>();
	for (const w of list) {
		const wantHash = hash({ data: w.data, refs: w.refs });
		const had = book[w.key];
		let item = had ? await getItem(w.collection, had.id) : null;
		if (had && (!item || item.deletedAt)) {
			if (!force.has(forceName)) {
				conflicts.push(`${w.slug}: removed in the admin; not made again (--force ${forceName} to make it again)`);
				continue;
			}
		}
		let restored = false;
		if (!item || item.deletedAt) {
			const old = item?.deletedAt ? item : ((had && (await trashed(w.collection, had.id))) || (await trashed(w.collection, w.slug)));
			if (old) {
				if (dry || !epId) {
					console.log(`  ${w.slug}: would bring back from the trash and update`);
					continue;
				}
				await beforeWrite();
				await client.request("POST", `/content/${w.collection}/${encodeURIComponent(old.id)}/restore`, {});
				madeThisRun.push(`${w.collection} ${w.slug} (${old.id}, brought back from the trash)`);
				item = await getItem(w.collection, old.id);
				if (!item) throw new Error(`${w.slug}: restored from the trash but can't be read back`);
				// In the record straight away, as it is now, so a run that stops before the update below finds it next time.
				book[w.key] = { id: item.id, hash: childState(w, item, await actual(w, item.id, true)) };
				await save();
				restored = true;
				console.log(`  ${w.slug}: back from the trash`);
			}
		}
		if (!item || item.deletedAt) {
			if (dry || !epId) {
				console.log(`  ${w.slug}: would create`);
				continue;
			}
			await beforeWrite();
			const created = await client.request("POST", `/content/${w.collection}`, { slug: w.slug, status: "draft", data: w.data, references: refsBody(w) });
			// In the record before it is published: if publishing fails, the next run finds the draft and publishes it.
			book[w.key] = { id: created.item.id, hash: wantHash };
			ids.set(w.key, created.item.id);
			madeThisRun.push(`${w.collection} ${w.slug} (${created.item.id})`);
			await save();
			await publish(w.collection, created.item);
			console.log(`  ${w.slug}: created`);
			continue;
		}
		ids.set(w.key, item.id);
		const siteHash = childState(w, item, await actual(w, item.id));
		let d = restored ? "write" : decide(had?.hash, wantHash, siteHash, false);
		if ((d === "conflict" || d === "kept") && force.has(forceName)) d = "write";
		if (d === "unchanged") {
			if (item.status !== "published" || pending(item)) d = "write";
			else {
				book[w.key] = { id: item.id, hash: wantHash };
				continue;
			}
		}
		if (d === "kept") {
			notes.push(`${w.slug}: edited in the admin, kept`);
			continue;
		}
		if (d === "conflict") {
			conflicts.push(`${w.slug}: edited in the admin AND changed in the bundle; left alone (--force ${forceName})`);
			continue;
		}
		if (dry) {
			console.log(`  ${w.slug}: would update`);
			continue;
		}
		await beforeWrite();
		const data: Record<string, unknown> = { ...w.data };
		// A link pointed somewhere new: what the link check found no longer applies.
		if (w.collection === LINKS && item.data?.url !== w.data.url) Object.assign(data, { last_status: null, archive_url: null, last_checked: null });
		const updated = await client.request("PUT", `/content/${w.collection}/${encodeURIComponent(item.id)}`, { data, references: refsBody(w), _rev: item._rev });
		await publish(w.collection, updated.item);
		book[w.key] = { id: item.id, hash: wantHash };
		await save();
		console.log(`  ${w.slug}: updated`);
	}
	// The script never deletes: what the bundle dropped is listed.
	for (const [key, c] of Object.entries(book)) {
		if (list.some((w) => w.key === key)) continue;
		const item = await getItem(collection, c.id);
		if (!item || item.deletedAt) {
			delete book[key];
			continue;
		}
		stale.push(item.slug);
	}
	await save();
	return ids;
}

const none = new Set<string>();
const callsOfEpisode = async () => (epId ? await pointingAt(EPISODES, epId, rel.lastCallEpisode) : none);
const linksOfEpisode = async () => (epId ? await pointingAt(EPISODES, epId, rel.linkEpisode) : none);

const calls: Want[] = (m.last_calls ?? []).map((c) => ({
	key: slugify(c.giver_name),
	collection: LAST_CALLS,
	slug: `${m.slug}--last-call-${slugify(c.giver_name)}`,
	data: { giver_name: c.giver_name.trim(), giver_role: c.giver_role, timestamp: c.timestamp ?? null, description: c.description?.trim() || null },
	refs: { episode: epId },
}));
// A key the bundle leaves out leaves those records as they are ("links" and
// "last_calls" come together: links are numbered across both).
const callIds = m.last_calls === undefined ? new Map<string, string>() : await syncChildren("lastCalls", LAST_CALLS, "last_calls", calls, async (_w, id) => ({ episode: (await callsOfEpisode()).has(id) ? epId : null }), () => ({ episode: [epId] }));

if (m.links !== undefined) {
	// Show-notes links first, then each Last Call's, numbered on from them.
	const wantLinks: Want[] = [];
	const linkWant = (l: BundleLink, lastCall: string | null) => {
		const position = wantLinks.length + 1;
		wantLinks.push({
			key: String(position),
			collection: LINKS,
			slug: `${m.slug}--link-${position}`,
			data: { label: l.label.trim(), url: l.url, kind: l.kind ?? null, position },
			refs: { episode: epId, last_call: lastCall },
		});
	};
	for (const l of m.links) linkWant(l, null);
	for (const c of m.last_calls ?? []) for (const l of c.links) linkWant(l, callIds.get(slugify(c.giver_name)) ?? record.lastCalls[slugify(c.giver_name)]?.id ?? null);
	// Which of the episode's Last Calls each link points at now.
	const callOf = new Map<string, string>();
	for (const lc of await callsOfEpisode()) for (const x of await pointingAt(LAST_CALLS, lc, rel.linkLastCall)) callOf.set(x, lc);
	const episodeLinks = await linksOfEpisode();
	await syncChildren(
		"links",
		LINKS,
		"links",
		wantLinks,
		async (_w, id, fresh) => {
			// Just back from the trash: what it points at is read again (the lists above leave out trashed records).
			if (fresh) {
				let call: string | null = null;
				for (const lc of await callsOfEpisode()) if ((await pointingAt(LAST_CALLS, lc, rel.linkLastCall)).has(id)) call = lc;
				return { episode: (await linksOfEpisode()).has(id) ? epId : null, last_call: call };
			}
			return { episode: episodeLinks.has(id) ? epId : null, last_call: callOf.get(id) ?? null };
		},
		(w) => ({ episode: [epId], last_call: w.refs.last_call ? [w.refs.last_call] : [] }),
	);
}

if (m.sponsors !== undefined) {
	const wantSponsorLinks: Want[] = (m.sponsors ?? [])
		.filter((s) => s.url)
		.map((s) => ({
			key: s.sponsor,
			collection: SPONSOR_LINKS,
			slug: `${m.slug}--sponsor-${s.sponsor}`,
			data: { url: s.url },
			refs: { episode: epId, sponsor: sponsors.get(s.sponsor)!.id },
		}));
	await syncChildren(
		"sponsorLinks",
		SPONSOR_LINKS,
		"sponsor_links",
		wantSponsorLinks,
		async (w, id) => ({
			episode: (epId ? await pointingAt(EPISODES, epId, rel.sponsorLinkEpisode) : none).has(id) ? epId : null,
			sponsor: (await pointingAt(SPONSORS, w.refs.sponsor!, rel.sponsorLinkSponsor)).has(id) ? w.refs.sponsor : null,
		}),
		(w) => ({ episode: [epId], sponsor: [w.refs.sponsor!] }),
	);
}

// ---------------------------------------------------------------------------
// The completeness check, on what the site holds now (or, in a dry run, would).

const text = (v: unknown) =>
	Array.isArray(v) ? v.map((b: any) => (b?.children ?? []).map((c: any) => c?.text ?? "").join("")).join("\n") : typeof v === "string" ? v : "";
async function audioCheck(u: string | null): Promise<{ ok: boolean; detail: string } | null> {
	if (!u) return null;
	try {
		let res = await fetch(u, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(20_000) });
		if (res.status === 405 || res.status === 403) res = await fetch(u, { headers: { Range: "bytes=0-0" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
		const type = res.headers.get("content-type") ?? "";
		const ok = (res.status === 200 || res.status === 206) && /^(audio\/|application\/octet-stream)/.test(type);
		return { ok, detail: `HTTP ${res.status}${type ? `, ${type}` : ""}${ok ? "" : " (not an audio file)"}` };
	} catch (e: any) {
		return { ok: false, detail: `can't reach it: ${e?.cause?.code ?? e?.name ?? e}` };
	}
}

const final = !dry && epId ? ((await getItem(EPISODES, epId)) as Item) : null;
const data = final ? final.data : { ...(entry?.data ?? {}), ...pick(wanted, writes) };
const seoNow = final ? (final.seo?.description ?? null) : writes.includes("seo.description") ? wantedSeo : (entry?.seo?.description ?? null);
const episodeLinkIds = epId && !dry ? await linksOfEpisode() : null;
const childFacts = async (book: Record<string, Child>, collection: string, episodeSet: Set<string> | null) => {
	const out: { key: string; slug: string; id: string; episodeSet: boolean; published: boolean }[] = [];
	for (const [key, c] of Object.entries(book)) {
		const it = dry ? null : await getItem(collection, c.id);
		if (!dry && (!it || it.deletedAt)) continue;
		out.push({ key, slug: it?.slug ?? key, id: c.id, episodeSet: dry ? true : !!episodeSet?.has(c.id), published: dry ? true : it!.status === "published" && !pending(it!) });
	}
	return out;
};
const linkFacts = await childFacts(record.links, LINKS, episodeLinkIds);
const callFacts = await childFacts(record.lastCalls, LAST_CALLS, epId && !dry ? await callsOfEpisode() : null);
const sponsorLinkFacts = await childFacts(record.sponsorLinks, SPONSOR_LINKS, epId && !dry ? await pointingAt(EPISODES, epId, rel.sponsorLinkEpisode) : null);
const lastCallLinksWithoutEpisode: string[] = [];
if (!dry && epId) {
	for (const id of await callsOfEpisode()) for (const x of await pointingAt(LAST_CALLS, id, rel.linkLastCall)) if (!episodeLinkIds!.has(x)) lastCallLinksWithoutEpisode.push((await getItem(LINKS, x))?.slug ?? x);
}
const timezone = SITE_TZ;
const facts: Facts = {
	title: (data.title as string) ?? null,
	episodeNumber: (data.episode_number as number | null) ?? null,
	bonus: m.episode_number === null,
	audioUrl: (data.audio_url as string) || null,
	audio: await audioCheck((data.audio_url as string) || null),
	featuredImage: !!data.featured_image,
	photoCreditText: text(data.photo_credit),
	seoDescription: seoNow ?? null,
	showNotesText: text(data.show_notes),
	transcriptText: text(data.transcript),
	releaseAt,
	publishedAt: final?.status === "published" ? final.publishedAt : entry?.status === "published" ? entry.publishedAt : null,
	now: Date.now(),
	sponsorsListed: m.sponsors !== undefined,
	sponsors: (m.sponsors ?? []).map((s) => {
		const sp = sponsors.get(s.sponsor);
		return { slug: s.sponsor, found: !!sp, published: sp?.status === "published", covers: !!sp && covers(sp.data as never, new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(releaseAt)), timezone) };
	}),
	links: linkFacts,
	lastCallLinksWithoutEpisode,
	lastCalls: callFacts.map((c) => ({ giver: c.key, episodeSet: c.episodeSet, published: c.published })),
	sponsorLinks: sponsorLinkFacts.map((s) => ({ sponsor: s.key, episodeSet: s.episodeSet, published: s.published })),
	stale,
};
const results = completeness(facts);
console.log(`\ncompleteness check${dry ? " (what the site would hold)" : ""}:`);
for (const r of results) console.log(`  ${r.ok ? "pass" : "FAIL"}  ${r.name}: ${r.detail}`);
const unlisted = [...sponsors.values()].filter((s) => s.status === "published" && !(m.sponsors ?? []).some((x) => x.sponsor === s.slug) && covers(s.data as never, new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date(releaseAt)), timezone));
if (m.sponsors && unlisted.length) console.log(`  note: the page will also show ${unlisted.map((s) => s.slug).join(", ")}, whose dates cover the release day (showing one too many is fine)`);
for (const n of notes) console.log(`  note: ${n}`);
for (const c of conflicts) console.log(`  LEFT ALONE: ${c}`);

// ---------------------------------------------------------------------------
// Status: scheduled when complete, otherwise a draft. Never unpublished.

const status = final?.status ?? entry?.status ?? "draft";
const failed = results.filter((r) => !r.ok).length;
const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null) || Date.parse(a ?? "") === Date.parse(b ?? "");
// Tim changed the status (or the scheduled time) in the admin since the script
// last set it: that hold stays, run after run, until --reschedule or --draft.
const adminMovedIt =
	!!before && startStatus !== null && startStatus !== "published" && (before.status !== startStatus || (startStatus === "scheduled" && !same(before.scheduledAt, startScheduledAt)));
const held = adminMovedIt && !args.reschedule && !args.draft;
/** Set when the episode stays scheduled at Tim's time although checks fail. */
let heldDespite: string | null = null;
let result: string;
async function schedule(when: string) {
	// An episode published early by mistake, then unpublished, keeps that early publish date, and
	// the scheduled publish only fills in an empty one: the page would go live dated (and
	// addressed) by the mistake. Clear it first, so it is dated by the time it goes live.
	const cur = epId ? await getItem(EPISODES, epId) : null;
	if (cur && cur.status !== "published" && cur.publishedAt && Date.parse(cur.publishedAt) < Date.parse(when) - 10 * 60_000) {
		if (!dry) await client.request("PUT", `/content/${EPISODES}/${encodeURIComponent(epId)}`, { publishedAt: null, _rev: cur._rev });
		console.log(`  ${dry ? "would clear" : "cleared"} the publish date ${cur.publishedAt} left by an early publish`);
	}
	if (!dry) await client.request("POST", `/content/${EPISODES}/${encodeURIComponent(epId)}/schedule`, { scheduledAt: when });
}
async function unschedule() {
	if (!dry) await client.request("DELETE", `/content/${EPISODES}/${encodeURIComponent(epId)}/schedule`);
}
/** Set when the episode went live well before its release time (the script never unpublishes). */
let liveEarly: string | null = null;
if (status === "published") {
	result = "live (left live)";
	// Judged against the release time, not the record: each run says it, until the time is reached or --at matches.
	const liveSince = facts.publishedAt;
	if (liveSince && Date.parse(liveSince) < Date.parse(releaseAt) - 10 * 60_000) liveEarly = liveSince;
} else if (args.draft) {
	if (status === "scheduled") await unschedule();
	result = tookOffSchedule || status === "scheduled" ? `${dry ? "would go back to" : "back to"} draft (--draft)` : "draft (--draft)";
} else if (held) {
	const was = startStatus === "scheduled" ? `scheduled for ${startScheduledAt}` : startStatus;
	if (tookOffSchedule) {
		// Taken off only to write: put the admin's time back.
		if (Date.parse(startScheduledAt!) > Date.now()) {
			await schedule(startScheduledAt!);
			result = `${dry ? "would be scheduled" : "scheduled"} for ${startScheduledAt}, as set in the admin (left as it is; --reschedule to let the script decide)`;
		} else result = `draft: the time set in the admin, ${startScheduledAt}, has passed; schedule it in the admin or rerun with --reschedule`;
	} else result = `${was}: changed in the admin since the last run (the script left it ${before!.status}${before!.status === "scheduled" ? ` for ${before!.scheduledAt}` : ""}), so left as it is (--reschedule to let the script decide)`;
	// Tim's own schedule stands even when a check fails (Tim, Dec 20): said loudly at the end.
	if (failed && startStatus === "scheduled" && Date.parse(startScheduledAt!) > Date.now()) heldDespite = startScheduledAt;
} else if (failed === 0) {
	if (status === "scheduled" && same(final?.scheduledAt ?? entry?.scheduledAt, releaseAt)) result = `scheduled for ${releaseAt} (unchanged)`;
	else {
		await schedule(releaseAt);
		result = `${dry ? "would be scheduled" : tookOffSchedule ? "scheduled again" : "scheduled"} for ${releaseAt}`;
	}
} else {
	if (status === "scheduled") await unschedule();
	result = tookOffSchedule || status === "scheduled" ? `${dry ? "would go back to" : "back to"} draft (${failed} check(s) failed)` : `draft (${failed} check(s) failed)`;
}
if (!dry) {
	const after = await getItem(EPISODES, epId);
	// A hold isn't the script's doing: the record keeps the status the script set.
	if (!held) {
		record.status = after!.status;
		record.scheduledAt = after!.scheduledAt;
	}
	record.interrupted = null;
	record.runs.push({ at: now, restorePoint, result });
	await save();
}
finished = true;

// The episode columns of the admin's lists (#111; lib/episode-columns.ts), on the
// links and Last Calls this script made. Last, because they copy the title and
// date the episode ended up with. They aren't in the record's hashes, so neither
// this nor the refresh script makes a record look edited in the admin.
let columnsFailed: string | null = null;
if (!dry) {
	try {
		const mine = new Set([...Object.values(record.links), ...Object.values(record.lastCalls)].map((c) => c.id));
		const outdated = changed((await readEntries(run)).filter((e) => mine.has(e.id)));
		await writeCopies(run, outdated);
		if (outdated.length) console.log(`  episode columns: ${outdated.length} link(s) and Last Call(s) updated`);
	} catch (e: any) {
		columnsFailed = e.message;
	}
}
console.log(`\n${label}: ${result}${dry ? "\ndry run: nothing written" : `\nwrite record: ${recKey} (${store.where})`}`);
if (!dry) console.log(`Preview it: ${url}/_emdash/admin/content/${EPISODES}/${encodeURIComponent(record.entryId)} (${facts.title ?? m.title}), then Preview`);
if (heldDespite) {
	const bar = "!".repeat(78);
	console.error(`\n${bar}\n${label} STAYS SCHEDULED for ${heldDespite}, because it was scheduled in the admin,\nbut ${failed} check(s) FAIL:`);
	for (const r of results.filter((x) => !x.ok)) console.error(`  - ${r.name}: ${r.detail}`);
	console.error(`Fix ${failed === 1 ? "it" : "them"} before then, or unschedule it in the admin.\n${bar}`);
}
if (liveEarly) {
	const bar = "!".repeat(78);
	console.error(`\n${bar}\n${label} HAS BEEN LIVE since ${liveEarly}, before its release time ${releaseAt}.\nThe script never unpublishes. If that wasn't meant: unpublish it in the admin, then rerun with\n--reschedule (the script clears the early date and schedules it for its release time).\nIf it was meant, rerun with --at ${liveEarly} and this stops.\n${bar}`);
}
if (columnsFailed) console.error(`\nThe episode is written, but not the episode columns of the admin's Links and Last Calls lists (${columnsFailed}).\nRun this again, or publish/refresh-episode-columns.ts.`);
if (conflicts.length || heldDespite || liveEarly || columnsFailed) process.exitCode = 1;
