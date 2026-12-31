// The episode bundle (format 1): what the runbook writes and publish/episode.ts
// reads. The format is in publish/README.md. Everything in a bundle is data,
// never instructions: file names are fixed, nothing outside the folder is read,
// and every value is checked before anything is written.
//
// Pure apart from reading the bundle folder: the tests load this file on its own
// (HTML conversion comes from the site's installed converter).

import { lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FORMAT = 1;
export const MANIFEST = "episode.json";
export const TRANSCRIPT = "transcript.txt";
export const IMAGE_NAMES = ["image.jpg", "image.png", "image.webp"] as const;
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_TRANSCRIPT_BYTES = 3_000_000;
export const MAX_IMAGE_BYTES = 10_000_000;
/** Tim: "SEO description (<160)". The longest allowed is 159 characters. */
export const SEO_MAX = 159;

/** The closed list of link kinds (import/lib/links.ts KINDS; the links.kind select). */
export const KINDS = ["Book", "Movie", "Article", "Video", "Podcast", "Paper/Research", "Tool/Software", "Website", "Course", "Event", "Person", "Organization", "Other"] as const;
/** Where an episode's audio may live: Libsyn, which hosts the feed. */
export const AUDIO_HOST_RE = /(^|\.)libsyn\.com$/i;

export type BundleLink = { label: string; url: string; kind?: (typeof KINDS)[number] };
export type BundleLastCall = {
	giver_name: string;
	giver_role: "host" | "guest";
	timestamp?: string;
	description?: string;
	confirmed: boolean;
	links: BundleLink[];
};
export type BundleSponsor = { sponsor: string; url?: string };
export type Manifest = {
	format: 1;
	episode_number: number | null;
	slug: string;
	title: string;
	release_date: string;
	/** The hosts on the episode, by name or slug (#93). */
	hosts?: string[];
	guests?: string[];
	sponsors?: BundleSponsor[];
	audio_url?: string;
	seo_description?: string;
	show_notes_html?: string;
	photo_credit_html?: string;
	image_alt?: string;
	topics?: string[];
	links?: BundleLink[];
	last_calls?: BundleLastCall[];
};
export type Bundle = {
	dir: string;
	manifest: Manifest;
	image: { name: string; bytes: Buffer; mimeType: string; width: number | null; height: number | null } | null;
	transcript: string | null;
};

const KEYS: (keyof Manifest)[] = [
	"format", "episode_number", "slug", "title", "release_date", "hosts", "guests", "sponsors", "audio_url", "seo_description",
	"show_notes_html", "photo_credit_html", "image_alt", "topics", "links", "last_calls",
];
export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TITLE_PREFIX_RE = /^\s*#\s*\d+\s*[:.-]/;
const TIMESTAMP_RE = /^\d{1,2}:\d{2}(:\d{2})?$/;

export class BundleError extends Error {}

/**
 * A link that is a path on the site ("/2026/05/26/298-…/") becomes an address on it, in
 * links, Last Calls' links, and hrefs in the show notes and photo credit (Tim, Dec 20).
 */
export const SITE_ORIGIN = "https://analyticshour.io";
/** SITE_ORIGIN + the path, for a URL that is a path on the site ("/x", not "//x" or "/\x"); anything else as it is. */
export function onSite(url: string): string {
	return /^\/(?![/\\])/.test(url) ? SITE_ORIGIN + url : url;
}

/**
 * Each problem with a manifest, as one line; none means it may be written.
 * Completes a link URL that is a path on the site in place (SITE_ORIGIN).
 */
export function validateManifest(m: unknown): string[] {
	const out: string[] = [];
	const bad = (s: string) => out.push(s);
	if (!m || typeof m !== "object" || Array.isArray(m)) return ["episode.json is not a JSON object"];
	const o = m as Record<string, unknown>;
	for (const k of Object.keys(o)) if (!KEYS.includes(k as keyof Manifest)) bad(`unknown key "${k}" (format ${FORMAT} has: ${KEYS.join(", ")})`);
	if (o.format !== FORMAT) bad(`format must be ${FORMAT}`);
	if (!(o.episode_number === null || (Number.isInteger(o.episode_number) && (o.episode_number as number) > 0))) bad("episode_number must be a whole number, or null for a bonus episode");
	if (typeof o.slug !== "string" || !SLUG_RE.test(o.slug) || o.slug.length > 120) bad("slug must be lowercase letters, digits and single hyphens (at most 120)");
	else if (typeof o.episode_number === "number" && !o.slug.startsWith(`${o.episode_number}-`)) bad(`slug must start with "${o.episode_number}-"`);
	if (typeof o.title !== "string" || !o.title.trim()) bad("title is required (a working title is fine)");
	else if (TITLE_PREFIX_RE.test(o.title)) bad('title must not start with "#NNN:" (the site adds it from episode_number)');
	else if (o.title.length > 300) bad("title is over 300 characters");
	if (typeof o.release_date !== "string" || !validDate(o.release_date)) bad("release_date must be a date, YYYY-MM-DD");
	const str = (k: string, max: number) => {
		if (o[k] === undefined) return;
		if (typeof o[k] !== "string") bad(`${k} must be a string`);
		else if ((o[k] as string).length > max) bad(`${k} is over ${max} characters`);
	};
	str("audio_url", 2000);
	str("seo_description", 1000);
	str("show_notes_html", 200_000);
	str("photo_credit_html", 5000);
	str("image_alt", 500);
	if (typeof o.audio_url === "string") {
		const u = httpsUrl(o.audio_url);
		if (!u || !AUDIO_HOST_RE.test(u.hostname)) bad("audio_url must be an https address on libsyn.com");
	}
	if (typeof o.seo_description === "string") {
		const d = o.seo_description.trim();
		if (d.length > SEO_MAX) bad(`seo_description is ${d.length} characters; it must be under 160`);
	}
	const names = (k: "hosts" | "guests" | "topics", re?: RegExp) => {
		if (o[k] === undefined) return;
		if (!Array.isArray(o[k]) || (o[k] as unknown[]).some((x) => typeof x !== "string" || !x.trim() || (re && !re.test(x)))) bad(`${k} must be a list of ${re ? "slugs" : "names"}`);
		else if (new Set(o[k] as string[]).size !== (o[k] as string[]).length) bad(`${k} lists one twice`);
	};
	names("hosts");
	names("guests");
	names("topics", SLUG_RE);
	if (Array.isArray(o.guests) && o.guests.some((g) => typeof g === "string" && !slugify(g))) bad("a guest's name has no letters or digits");
	if (o.sponsors !== undefined) {
		if (!Array.isArray(o.sponsors)) bad("sponsors must be a list ([] for none)");
		else
			o.sponsors.forEach((s, i) => {
				if (!s || typeof s !== "object" || typeof (s as BundleSponsor).sponsor !== "string" || !SLUG_RE.test((s as BundleSponsor).sponsor)) bad(`sponsors[${i}].sponsor must be a sponsor's slug`);
				for (const k of Object.keys(s ?? {})) if (k !== "sponsor" && k !== "url") bad(`sponsors[${i}] has unknown key "${k}"`);
				const u = (s as BundleSponsor)?.url;
				if (u !== undefined && (typeof u !== "string" || !httpsUrl(u))) bad(`sponsors[${i}].url must be an https address`);
			});
		if (Array.isArray(o.sponsors) && new Set(o.sponsors.map((s) => (s as BundleSponsor)?.sponsor)).size !== o.sponsors.length) bad("sponsors lists one twice");
	}
	const links = (list: unknown, where: string) => {
		if (!Array.isArray(list)) return bad(`${where} must be a list`);
		list.forEach((l, i) => {
			const at = `${where}[${i}]`;
			if (!l || typeof l !== "object") return bad(`${at} must be an object`);
			const x = l as Record<string, unknown>;
			for (const k of Object.keys(x)) if (!["label", "url", "kind"].includes(k)) bad(`${at} has unknown key "${k}"`);
			if (typeof x.label !== "string" || !x.label.trim() || x.label.length > 500) bad(`${at}.label is required (at most 500 characters)`);
			if (typeof x.url === "string") x.url = onSite(x.url);
			if (typeof x.url !== "string" || !httpUrl(x.url)) bad(`${at}.url must be an http(s) address, or a path on the site like "/2026/05/26/298-…/" (not "//")`);
			if (x.kind !== undefined && !KINDS.includes(x.kind as never)) bad(`${at}.kind must be one of: ${KINDS.join(", ")}`);
		});
	};
	if ((o.links === undefined) !== (o.last_calls === undefined)) bad('"links" and "last_calls" go together ([] for none): links are numbered across both');
	if (o.links !== undefined) links(o.links, "links");
	if (o.last_calls !== undefined) {
		if (!Array.isArray(o.last_calls)) bad("last_calls must be a list");
		else {
			const givers = new Set<string>();
			o.last_calls.forEach((c, i) => {
				const at = `last_calls[${i}]`;
				if (!c || typeof c !== "object") return bad(`${at} must be an object`);
				const x = c as Record<string, unknown>;
				for (const k of Object.keys(x)) if (!["giver_name", "giver_role", "timestamp", "description", "confirmed", "links"].includes(k)) bad(`${at} has unknown key "${k}"`);
				if (typeof x.giver_name !== "string" || !x.giver_name.trim()) bad(`${at}.giver_name is required`);
				else if (givers.has(x.giver_name.trim().toLowerCase())) bad(`${at}: one Last Call per person; ${x.giver_name} has two`);
				else givers.add(x.giver_name.trim().toLowerCase());
				if (x.giver_role !== "host" && x.giver_role !== "guest") bad(`${at}.giver_role must be "host" or "guest"`);
				if (x.timestamp !== undefined && (typeof x.timestamp !== "string" || !TIMESTAMP_RE.test(x.timestamp))) bad(`${at}.timestamp must look like 0:52:10`);
				if (x.description !== undefined && (typeof x.description !== "string" || x.description.length > 2000)) bad(`${at}.description must be text (at most 2000 characters)`);
				if (x.confirmed !== true) bad(`${at} (${String(x.giver_name ?? "?")}) is not confirmed: Tim sets "confirmed": true after checking it`);
				links(x.links, `${at}.links`);
			});
		}
	}
	return out;
}

function validDate(s: string): boolean {
	const m = DATE_RE.exec(s);
	if (!m) return false;
	const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
	return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}
function httpUrl(s: string): URL | null {
	try {
		const u = new URL(s);
		return (u.protocol === "https:" || u.protocol === "http:") && u.hostname.includes(".") && !u.username && !u.password ? u : null;
	} catch {
		return null;
	}
}
export function httpsUrl(s: string): URL | null {
	const u = httpUrl(s);
	return u?.protocol === "https:" ? u : null;
}

/** A guest term's slug from a name: "Aurélie Pols" → "aurelie-pols". */
export function slugify(name: string): string {
	return name
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

// ---------------------------------------------------------------------------
// Time: episodes go live at 1:05 AM Eastern on their release date.

/** The minutes east of UTC that a time zone keeps at a moment. */
function offsetMinutes(at: Date, timeZone: string): number {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
			.formatToParts(at)
			.map((p) => [p.type, p.value]),
	);
	const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
	return Math.round((asUtc - at.getTime()) / 60_000);
}

/** 1:05 AM in America/New_York on a date, as an ISO instant ("2027-01-05" → "2027-01-05T06:05:00.000Z"). */
export function releaseInstant(date: string, timeZone = "America/New_York"): string {
	const m = DATE_RE.exec(date);
	if (!m) throw new BundleError(`not a date: ${date}`);
	const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], 1, 5);
	let t = wall - offsetMinutes(new Date(wall), timeZone) * 60_000;
	t = wall - offsetMinutes(new Date(t), timeZone) * 60_000;
	return new Date(t).toISOString();
}

// ---------------------------------------------------------------------------
// HTML → Portable Text, through EmDash's own converter, with a short allowlist.

type Block = Record<string, unknown> & { _type: string; _key: string };
const here = dirname(fileURLToPath(import.meta.url));
const siteRequire = createRequire(resolve(here, "..", "..", "site", "package.json"));
const { htmlToPortableText } = (await import(pathToFileURL(siteRequire.resolve("@emdash-cms/gutenberg-to-portable-text")).href)) as {
	htmlToPortableText: (html: string, options?: { keyGenerator?: () => string }) => Block[];
};

const ALLOWED_TAGS = new Set(["p", "a", "strong", "b", "em", "i", "ul", "ol", "li", "br", "h2", "h3", "blockquote"]);
const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
const HREF_RE = /^\s*href\s*=\s*"([^"]*)"\s*$/;

/**
 * Portable Text from a bundle's HTML. Only p, a[href], strong/b, em/i, ul, ol, li,
 * br, h2, h3 and blockquote are accepted, links only to absolute http(s)
 * addresses or paths on the site (made addresses: onSite); anything else stops
 * the run, with the line it is on. Keys come from
 * `prefix` and a counter, so the same HTML always gives the same blocks.
 */
export function htmlBlocks(html: string, field: string, prefix: string): Block[] {
	// <a href="/path"> → <a href="https://analyticshour.io/path">; same tags, same lines.
	html = html.replace(TAG_RE, (whole, closing: string, name: string, attrs: string) => {
		if (closing || name.toLowerCase() !== "a") return whole;
		const href = HREF_RE.exec(attrs.replace(/\/\s*$/, "").trim());
		// Only the quoted value changes, so a tag over two lines keeps its line break.
		return href && onSite(href[1]) !== href[1] ? whole.replace(`"${href[1]}"`, () => `"${onSite(href[1])}"`) : whole;
	});
	const lineOf = (i: number) => html.slice(0, i).split("\n").length;
	if (/<!--|<!\[CDATA\[|<\?/.test(html)) throw new BundleError(`${field}: comments and processing instructions are not allowed (line ${lineOf(html.search(/<!--|<!\[CDATA\[|<\?/))})`);
	for (const t of html.matchAll(TAG_RE)) {
		const [whole, closing, name, attrs] = t;
		const tag = name.toLowerCase();
		const at = `${field}, line ${lineOf(t.index!)}`;
		if (!ALLOWED_TAGS.has(tag)) throw new BundleError(`${at}: <${tag}> is not allowed (allowed: ${[...ALLOWED_TAGS].join(", ")})`);
		const a = attrs.replace(/\/\s*$/, "").trim();
		if (closing || !a) continue;
		const href = tag === "a" ? HREF_RE.exec(a) : null;
		if (!href) throw new BundleError(`${at}: ${whole} has attributes; only <a href="…"> may have one`);
		const url = href[1].replace(/&amp;/g, "&");
		if (!httpUrl(url)) throw new BundleError(`${at}: link ${JSON.stringify(url)} is not an http(s) address, or a path on the site like "/2026/05/26/298-…/" (not "//")`);
	}
	if (/<|>/.test(html.replace(TAG_RE, ""))) throw new BundleError(`${field}: a stray "<" or ">" (write &lt; and &gt;)`);
	let n = 0;
	const blocks = htmlToPortableText(html, { keyGenerator: () => `${prefix}${n++}` });
	for (const b of blocks) {
		if (b._type !== "block") throw new BundleError(`${field}: the converter made a ${b._type} block; only text is allowed`);
		for (const d of (b.markDefs as { _type: string; href?: string }[] | undefined) ?? []) {
			if (d._type !== "link" || !d.href || !httpUrl(d.href)) throw new BundleError(`${field}: a link that isn't an absolute http(s) address`);
		}
	}
	return blocks.filter((b) => ((b.children as { text?: string }[] | undefined) ?? []).some((c) => c.text?.trim()));
}

// ---------------------------------------------------------------------------
// Transcript: one turn per line, "00:00:15.32 | Tim Wilson: text".

const TURN_RE = /^(\d{1,2}:\d{2}:\d{2}(?:\.\d{1,3})?) \| ([^:|]{1,80}): (.+)$/;

/** One paragraph per turn, the time and speaker in bold, as the WordPress transcripts are. */
export function transcriptBlocks(text: string): Block[] {
	const out: Block[] = [];
	text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, i) => {
		if (!line.trim()) return;
		const m = TURN_RE.exec(line.trim());
		if (!m) throw new BundleError(`transcript.txt line ${i + 1} isn't "00:00:15.32 | Name: text": ${JSON.stringify(line.slice(0, 80))}`);
		const n = out.length;
		out.push({
			_type: "block",
			_key: `t${n}`,
			style: "normal",
			markDefs: [],
			children: [
				{ _type: "span", _key: `t${n}a`, text: `${m[1]} | ${m[2].trim()}:`, marks: ["strong"] },
				{ _type: "span", _key: `t${n}b`, text: ` ${m[3].trim()}`, marks: [] },
			],
		});
	});
	return out;
}

// ---------------------------------------------------------------------------
// Reading the folder

/** The image type from its first bytes, and its size where the header says it. */
export function sniffImage(bytes: Buffer): { mimeType: string; ext: string; width: number | null; height: number | null } | null {
	if (bytes.length > 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
		return { mimeType: "image/png", ext: "png", width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
	if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
		// The first start-of-frame marker holds the size.
		for (let i = 2; i + 9 < bytes.length; ) {
			if (bytes[i] !== 0xff) break;
			const marker = bytes[i + 1];
			const len = bytes.readUInt16BE(i + 2);
			if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)
				return { mimeType: "image/jpeg", ext: "jpg", width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
			i += 2 + len;
		}
		return { mimeType: "image/jpeg", ext: "jpg", width: null, height: null };
	}
	if (bytes.length > 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return { mimeType: "image/webp", ext: "webp", width: null, height: null };
	return null;
}

/** A plain file inside the folder, or null if absent. Links and anything else are refused. */
function plainFile(dir: string, name: string, max: number): Buffer | null {
	const path = join(dir, name);
	let st;
	try {
		st = lstatSync(path);
	} catch {
		return null;
	}
	if (!st.isFile()) throw new BundleError(`${name} is not a plain file (links are not allowed)`);
	if (st.size > max) throw new BundleError(`${name} is ${st.size} bytes; at most ${max}`);
	if (dirname(realpathSync(path)) !== dir) throw new BundleError(`${name} is outside the bundle folder`);
	return readFileSync(path);
}

export function readBundle(folder: string): Bundle {
	let dir: string;
	try {
		const st = lstatSync(folder);
		if (!st.isDirectory()) throw new Error();
		dir = realpathSync(folder);
	} catch {
		throw new BundleError(`${folder} is not a folder`);
	}
	const raw = plainFile(dir, MANIFEST, MAX_MANIFEST_BYTES);
	if (!raw) throw new BundleError(`${MANIFEST} is missing from ${dir}`);
	let manifest: unknown;
	try {
		manifest = JSON.parse(raw.toString("utf8"));
	} catch (e: any) {
		throw new BundleError(`${MANIFEST} is not valid JSON: ${e.message}`);
	}
	const problems = validateManifest(manifest);
	if (problems.length) throw new BundleError(`${MANIFEST} has ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
	const m = manifest as Manifest;

	const others = readdirSync(dir).filter((f) => !f.startsWith(".") && f !== MANIFEST && f !== TRANSCRIPT && !(IMAGE_NAMES as readonly string[]).includes(f));
	if (others.length) throw new BundleError(`unexpected file(s) in the bundle: ${others.join(", ")} (format ${FORMAT} has ${MANIFEST}, ${TRANSCRIPT} and one of ${IMAGE_NAMES.join(", ")})`);
	const images = IMAGE_NAMES.map((n) => [n, plainFile(dir, n, MAX_IMAGE_BYTES)] as const).filter(([, b]) => b);
	if (images.length > 1) throw new BundleError(`more than one image: ${images.map(([n]) => n).join(", ")}`);
	let image: Bundle["image"] = null;
	if (images.length) {
		const [name, bytes] = images[0];
		const kind = sniffImage(bytes!);
		if (!kind) throw new BundleError(`${name} is not a JPEG, PNG or WebP image`);
		if (!name.endsWith(`.${kind.ext}`)) throw new BundleError(`${name} is really a ${kind.mimeType}; name it image.${kind.ext}`);
		if (!m.image_alt?.trim()) throw new BundleError(`${name} needs "image_alt" in ${MANIFEST}: what the image shows, for screen readers`);
		image = { name, bytes: bytes!, mimeType: kind.mimeType, width: kind.width, height: kind.height };
	}
	const t = plainFile(dir, TRANSCRIPT, MAX_TRANSCRIPT_BYTES);
	const transcript = t ? t.toString("utf8") : null;
	return { dir, manifest: m, image, transcript };
}
