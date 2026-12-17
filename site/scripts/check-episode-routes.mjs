// Check the episode route against a running local site with imported episodes.
//
//   node scripts/check-episode-routes.mjs [--url http://localhost:4321] [--allow-missing slug,...]
//   EMDASH_HEADERS=... node scripts/check-episode-routes.mjs --url https://staging.example.com
//
// EMDASH_HEADERS (newline-separated "Name: Value" pairs, e.g. the Cloudflare
// Access service-token headers) is sent with every request, as the emdash CLI
// does. It is read from the environment only and never printed. A non-local
// --url requires it.
//
// 1. Every path in ../import/data/legacy-paths.json (the old sitemap) returns
//    200 and is the right episode: its <link rel="canonical"> is that same
//    path (an episode's canonical is its legacy_path, and each legacy_path
//    belongs to one episode) and its <h1> isn't empty. A path in
//    drop_episodes (../import/data/topics.json) must 301 off the site instead.
// 2. #312, which has no legacy_path, is served at its urlPattern URL and not
//    at a wrong date.
// 3. An unknown dated path returns 404.
// 4. Every other old address that moved (../import/data/old-addresses.json: image,
//    tag, category, guest and dropped pages from the WordPress sitemaps, the feed,
//    author pages and the survey dataset) returns a 301 to the address listed there,
//    and so do the years and months of the old posts (/2016/, /2016/12/, and /page/2/ of each), to /episodes/.
// 5. Every file uploaded to WordPress that is in the media library
//    (../src/data/old-uploads.json), and the survey dataset, returns a 301 to the same
//    file, byte for byte. An uploaded file that isn't there returns 404.
// Exits 1 if any check fails, except sitemap paths for slugs passed with
// --allow-missing (episodes known not to be imported), which must 404.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseHeadersFromEnv } from "emdash/client/cf-access";

const { values: args } = parseArgs({
	options: {
		url: { type: "string", default: "http://localhost:4321" },
		"allow-missing": { type: "string", default: "" },
	},
});
const base = args.url.replace(/\/$/, "");
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base);
const headers = parseHeadersFromEnv();
if (!isLocal && Object.keys(headers).length === 0) {
	console.error("error: EMDASH_HEADERS is not set (required for a non-local --url)");
	process.exit(2);
}
const allowMissing = new Set(args["allow-missing"].split(",").filter(Boolean));
const legacy = JSON.parse(readFileSync(new URL("../../import/data/legacy-paths.json", import.meta.url), "utf8"));

const dropped = JSON.parse(readFileSync(new URL("../../import/data/topics.json", import.meta.url), "utf8")).drop_episodes;

const pick = (html, re) => (html.match(re) ?? [])[1] ?? null;
const decode = (s) => s?.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

async function get(path) {
	const res = await fetch(base + path, { headers, redirect: "manual" });
	const html = await res.text();
	return {
		status: res.status,
		location: res.headers.get("location"),
		canonical: pick(html, /<link rel="canonical" href="([^"]*)"/),
		title: decode(pick(html, /<title>([^<]*)<\/title>/)),
		h1: decode(pick(html, /<h1[^>]*>([^<]*)<\/h1>/)),
	};
}

const failures = [];
const expectedMissing = [];
const redirected = [];
let ok = 0;

// 1. Every sitemap path, a few at a time.
const entries = Object.entries(legacy);
for (let i = 0; i < entries.length; i += 8) {
	await Promise.all(
		entries.slice(i, i + 8).map(async ([slug, path]) => {
			const r = await get(path);
			if (Object.hasOwn(dropped, path)) {
				if (r.status === 301 && /^https:\/\//.test(r.location ?? "")) redirected.push(`${path} -> ${r.location}`);
				else failures.push(`${path}: expected a 301 off the site for a post not imported, got ${r.status} ${r.location ?? ""}`);
				return;
			}
			if (allowMissing.has(slug)) {
				if (r.status === 404) expectedMissing.push(`${path} (${slug})`);
				else failures.push(`${path}: expected 404 for a slug not imported, got ${r.status}`);
				return;
			}
			if (r.status !== 200) return failures.push(`${path}: HTTP ${r.status}`);
			if (r.canonical !== base + path) return failures.push(`${path}: canonical is ${r.canonical}`);
			if (!r.h1?.trim()) return failures.push(`${path}: empty <h1>`);
			ok++;
		}),
	);
}

// 2. #312 (no legacy_path) at its urlPattern date, and not at another date.
const p312 = "/2026/12/08/312-sparse-data-doesnt-mean-sparse-value/";
const r312 = await get(p312);
if (r312.status !== 200 || r312.canonical !== base + p312 || !r312.h1?.startsWith("#312:")) {
	failures.push(`${p312}: HTTP ${r312.status}, canonical ${r312.canonical}, h1 ${r312.h1}`);
}
const wrong312 = await get("/2026/12/09/312-sparse-data-doesnt-mean-sparse-value/");
if (wrong312.status !== 404) failures.push(`#312 at a wrong date: expected 404, got ${wrong312.status}`);

// An imported episode is not served at a date-derived URL other than its legacy_path.
const wrong308 = await get("/2026/10/12/308-ai-changes-everything-analytical-fundamentals-still-apply/");
if (wrong308.status !== 404) failures.push(`#308 at a wrong date: expected 404, got ${wrong308.status}`);

// 3. Unknown path.
const unknown = await get("/2019/01/01/no-such-episode/");
if (unknown.status !== 404) failures.push(`unknown path: expected 404, got ${unknown.status}`);

// 4. Old addresses that moved.
const archives = Object.values(legacy).flatMap((path) => {
	const [, year, month] = path.split("/");
	return [`/${year}/`, `/${year}/${month}/`, `/${year}/page/2/`, `/${year}/${month}/page/2/`];
});
const moved = Object.entries({
	...JSON.parse(readFileSync(new URL("../../import/data/old-addresses.json", import.meta.url), "utf8")),
	...Object.fromEntries(archives.map((path) => [path, "/episodes/"])),
});
let movedOk = 0;
for (let i = 0; i < moved.length; i += 8) {
	await Promise.all(
		moved.slice(i, i + 8).map(async ([path, to]) => {
			const r = await get(path);
			const location = r.location?.startsWith(`${base}/`) ? r.location.slice(base.length) : r.location;
			if (r.status === 301 && location === to) movedOk++;
			else failures.push(`${path}: expected a 301 to ${to}, got ${r.status} ${r.location ?? ""}`);
		}),
	);
}

// 5. Uploaded files. The last hop is a file on this site: sha1 of its bytes is its content hash.
const UPLOADS = "/wp-content/uploads/";
const uploads = Object.entries(JSON.parse(readFileSync(new URL("../src/data/old-uploads.json", import.meta.url), "utf8")));
let uploadsOk = 0;
async function file(path) {
	const res = await fetch(base + path, { headers });
	const bytes = new Uint8Array(await res.arrayBuffer());
	return { status: res.status, redirected: res.redirected, size: bytes.length, hash: `sha1:${createHash("sha1").update(bytes).digest("hex")}`, type: res.headers.get("content-type") };
}
for (let i = 0; i < uploads.length; i += 8) {
	await Promise.all(
		uploads.slice(i, i + 8).map(async ([name, hash]) => {
			const path = UPLOADS + name.split("/").map(encodeURIComponent).join("/");
			const first = await get(path);
			const r = first.status === 301 ? await file(path) : first;
			if (r.status === 200 && r.hash === hash) uploadsOk++;
			else failures.push(`${path}: expected a 301 to the file ${hash}, got ${first.status}, then ${r.status} ${r.hash ?? ""}`);
		}),
	);
}
const dataset = await file(Object.keys(Object.fromEntries(moved)).find((path) => path.endsWith(".xlsx")));
if (dataset.status !== 200 || !dataset.type?.includes("spreadsheetml") || !dataset.size) failures.push(`survey dataset: HTTP ${dataset.status}, ${dataset.type}, ${dataset.size} bytes`);
const noFile = await get(`${UPLOADS}2016/01/no-such-file.jpg`);
if (noFile.status !== 404) failures.push(`unknown upload: expected 404, got ${noFile.status}`);

console.log(`sitemap paths: ${entries.length}; 200 with the right episode: ${ok}; expected missing (404): ${expectedMissing.length}`);
for (const m of redirected) console.log(`  not imported, 301 as expected: ${m}`);
for (const m of expectedMissing) console.log(`  not imported, 404 as expected: ${m}`);
console.log(`#312 at its urlPattern URL: HTTP ${r312.status}, h1 "${r312.h1}"; at a wrong date: HTTP ${wrong312.status}`);
console.log(`#308 at a wrong date: HTTP ${wrong308.status}; unknown path: HTTP ${unknown.status}`);
console.log(`uploaded files: ${uploads.length}; 301 to the same file: ${uploadsOk}; survey dataset: HTTP ${dataset.status}, ${dataset.size} bytes`);
console.log(`old addresses that moved: ${moved.length}; 301 to the right place: ${movedOk}`);
if (failures.length) {
	console.log(`\nFAILED (${failures.length}):`);
	for (const f of failures) console.log(`  ${f}`);
	process.exit(1);
}
console.log("all checks passed");
