// Writes site/src/data/old-uploads.json: WordPress's address for each uploaded file
// that is now in EmDash's media library → the file's content hash. The site redirects
// the old address with it (site/src/pages/wp-content/[...path].ts). Media
// addresses differ per site, so the list has hashes, not addresses.
//
//   EMDASH_TOKEN=... EMDASH_HEADERS=... node import/old-uploads.ts --url <site> [--out <file>]
//
// Only reads: the site's media library, the staged import (import/.work/raw.db) and
// WordPress's public list of files at analyticshour.io. So run it before the domain
// moves, and commit the result. Same --url rules as hosts.ts.

import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { DATASET } from "./lib/map-page.ts";
import { contentHash, type TargetMedia } from "./lib/media.ts";

const WORDPRESS = "https://analyticshour.io";
const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
	options: {
		url: { type: "string", default: "http://localhost:4321" },
		db: { type: "string", default: resolve(here, ".work", "raw.db") },
		out: { type: "string", default: resolve(here, "..", "site", "src", "data", "old-uploads.json") },
	},
});
const url = args.url!.replace(/\/$/, "");
const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
if (!/^https?:\/\/[^\s/]+$/.test(url)) die("--url must be an origin like https://example.com, with no path");
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(url);
// Presence checks only: the values are never printed.
if (!isLocal && !process.env.EMDASH_TOKEN) die("EMDASH_TOKEN is not set (required for a non-local --url)");
if (!isLocal && !process.env.EMDASH_HEADERS) die("EMDASH_HEADERS is not set (required for a non-local --url)");

const siteRequire = createRequire(resolve(here, "..", "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor, parseHeadersFromEnv } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const client = new EmDashClient({
	baseUrl: url,
	...(isLocal ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

const library = new Map<string, string>();
let cursor: string | undefined;
do {
	const page = await client.mediaList({ limit: 100, ...(cursor ? { cursor } : {}) });
	for (const it of page.items as TargetMedia[]) if (it.contentHash) library.set(it.contentHash, it.filename);
	cursor = page.nextCursor ?? undefined;
} while (cursor);

// What the import calls each file. Two files can share a name (image.png).
const db = new DatabaseSync(args.db!, { readOnly: true });
const staged = new Map<string, string[]>();
for (const r of db.prepare("SELECT filename, content_hash FROM media").all() as { filename: string; content_hash: string }[]) staged.set(r.filename, [...(staged.get(r.filename) ?? []), r.content_hash]);
db.close();

const files: string[] = [];
for (let page = 1, pages = 1; page <= pages; page++) {
	const res = await fetch(`${WORDPRESS}/wp-json/wp/v2/media?per_page=100&page=${page}&_fields=source_url`);
	pages = Number(res.headers.get("x-wp-totalpages"));
	if (!res.ok || !pages) die(`${WORDPRESS} didn't list its files (HTTP ${res.status}); nothing was written`);
	for (const f of (await res.json()) as { source_url: string }[]) files.push(f.source_url);
}

const pathOf = (file: string) => decodeURIComponent(new URL(file).pathname).replace(/^\/wp-content\/uploads\//, "");
const nameOf = (file: string) => pathOf(file).split("/").at(-1)!;
const uses = new Map<string, number>();
for (const f of files) uses.set(nameOf(f), (uses.get(nameOf(f)) ?? 0) + 1);

const out: Record<string, string> = {};
let compared = 0;
for (const file of files) {
	if (new URL(file).pathname === new URL(DATASET.source).pathname) continue; // a redirect of its own, in astro.config.mjs
	const path = pathOf(file);
	let [hash, other] = staged.get(nameOf(file)) ?? [];
	if (!hash || other || uses.get(nameOf(file))! > 1) {
		// No file of that name, or more than one, in the import or on WordPress: go by the bytes.
		const res = await fetch(file);
		if (!res.ok) die(`${file}: HTTP ${res.status}; nothing was written`);
		hash = contentHash(new Uint8Array(await res.arrayBuffer()));
		compared++;
	}
	if (library.has(hash)) out[path] = hash;
}
// A picture edited or scaled down by WordPress is name-e1726151692976.jpg or
// name-scaled.jpg, but its smaller copies kept the old name: name-300x200.jpg. List
// the old name too, unless it's another file.
for (const [path, hash] of Object.entries(out)) {
	const before = path.replace(/-e\d{13}(?=\.\w+$)/, "").replace(/-scaled(?=\.\w+$)/, "");
	if (before !== path && !files.some((f) => pathOf(f) === before)) out[before] ??= hash;
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(args.out!, `${JSON.stringify(sorted, null, "\t")}\n`);

const mapped = new Set(Object.values(out));
console.log(`WordPress files: ${files.length} (${compared} compared by content); in the media library, so redirected: ${Object.keys(out).length}`);
console.log(`in the media library without an old address: ${[...library].filter(([h]) => !mapped.has(h)).map(([, name]) => name).join(", ") || "none"}`);
