// One-time: read the live WordPress post sitemap and save slug -> old path
// (e.g. "001-becoming-a-better-digital-analyst" -> "/2015/01/03/001-becoming-a-better-digital-analyst/")
// to src/data/legacy-paths.json.
//
// Run from spike/:  node scripts/fetch-legacy-paths.mjs
//
// Paths come from the sitemap rather than from each post's date because the
// WordPress timezone setting changed over the years, so the stored dates
// don't reliably give the old URL.

import { mkdir, writeFile } from "node:fs/promises";

const SITEMAP = "https://analyticshour.io/post-sitemap.xml";
const OUT = new URL("../src/data/legacy-paths.json", import.meta.url);
const DATED = /^\/(\d{4})\/(\d{2})\/(\d{2})\/([^/]+)\/$/;

const res = await fetch(SITEMAP, { headers: { "user-agent": "legacy-path-export/1.0" } });
if (!res.ok) throw new Error(`${SITEMAP}: HTTP ${res.status}`);
const xml = await res.text();

const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)]
	.map((m) => m[1].replace(/&amp;/g, "&"))
	// <image:loc> entries are images, not posts; only keep page URLs on the site.
	.filter((u) => !/\.(jpe?g|png|gif|webp|svg)$/i.test(u));

const paths = {};
const skipped = [];
for (const loc of locs) {
	const { pathname } = new URL(loc);
	const m = pathname.match(DATED);
	if (!m) {
		skipped.push(loc);
		continue;
	}
	const slug = decodeURIComponent(m[4]);
	if (paths[slug] && paths[slug] !== pathname) throw new Error(`Duplicate slug ${slug}: ${paths[slug]} and ${pathname}`);
	paths[slug] = pathname;
}

const sorted = Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b)));
await mkdir(new URL(".", OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(sorted, null, "\t") + "\n");

console.log(`${locs.length} URLs in sitemap, ${Object.keys(sorted).length} dated post paths written to src/data/legacy-paths.json`);
if (skipped.length) console.log(`Skipped (not /YYYY/MM/DD/slug/):\n  ${skipped.join("\n  ")}`);
