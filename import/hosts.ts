// Creates the show's hosts in EmDash's `hosts` collection.
//
//   node import/hosts.ts --url http://localhost:4321 [--dry-run]
//
// Reads import/data/hosts.json; photos come from site/public/hosts/. Hosts are
// edited in the admin from then on: one that already exists (matched on slug,
// in any status, or on name) is never changed, published or brought back from
// the trash. If a run is interrupted between creating a host and publishing it,
// publish the draft in the admin.
//
// Same --url rules, dev bypass, EMDASH_TOKEN and EMDASH_HEADERS as pages.ts.
// Run schema/2026-12-12-create-hosts.sh first.

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { contentHash, imageFieldValue, TargetLibrary } from "./lib/media.ts";

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
	options: {
		url: { type: "string", default: "http://localhost:4321" },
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

type Host = { slug: string; name: string; sort_name: string; photo: string; linkedin_url: string; bio: string; active: boolean };
const TEXT_FIELDS = ["name", "sort_name", "linkedin_url", "bio", "active"] as const;
const hosts = JSON.parse(readFileSync(resolve(here, "data", "hosts.json"), "utf8")) as Host[];

const siteRequire = createRequire(resolve(here, "..", "site", "package.json"));
const { EmDashClient } = await import(pathToFileURL(siteRequire.resolve("emdash/client")).href);
const { customHeadersInterceptor, parseHeadersFromEnv } = await import(pathToFileURL(siteRequire.resolve("emdash/client/cf-access")).href);
const client = new EmDashClient({
	baseUrl: url,
	...(isLocal ? { devBypass: true } : { token: process.env.EMDASH_TOKEN }),
	interceptors: [customHeadersInterceptor(parseHeadersFromEnv())],
});

const schemaRes = await client.requestRaw("GET", "/schema/collections/hosts?includeFields=true");
if (schemaRes.status === 404) die("there is no hosts collection; nothing was written. Run schema/2026-12-12-create-hosts.sh first");
await client.assertOk(schemaRes);
const fields = new Set(((await schemaRes.json()).data.item.fields as { slug: string }[]).map((f) => f.slug));
for (const f of [...TEXT_FIELDS, "photo"]) if (!fields.has(f)) die(`the hosts collection has no ${f} field; nothing was written`);

type Item = { id: string; slug: string; status: string; data: Record<string, unknown> };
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
const existing = await listAll("/content/hosts");
const trashed = await listAll("/content/hosts/trash");
const match = (items: Item[], h: Host) => items.find((i) => i.slug === h.slug || i.data?.name === h.name);
// The content API gives a boolean as SQLite stores it (0/1).
const sameText = (i: Item, h: Host) => TEXT_FIELDS.every((f) => (f === "active" ? Boolean(i.data[f]) : i.data[f]) === h[f]);

const target = new TargetLibrary(client, dryRun);
await target.load();

for (const h of hosts) {
	const have = match(existing, h);
	let action: string;
	if (have) {
		action = `exists (${have.status}), left alone`;
	} else if (match(trashed, h)) {
		action = "in the trash, left alone";
	} else {
		const path = resolve(here, "..", "site", "public", "hosts", h.photo);
		const t = await target.ensure({ storageKey: h.photo, filename: h.photo, mimeType: "image/jpeg", width: 600, height: 600, alt: h.name, contentHash: contentHash(readFileSync(path)), path });
		if (dryRun) action = "would create";
		else {
			const data = { ...Object.fromEntries(TEXT_FIELDS.map((f) => [f, h[f]])), photo: imageFieldValue(t, h.name) };
			const created = await client.request("POST", "/content/hosts", { slug: h.slug, status: "draft", data });
			await client.request("POST", `/content/hosts/${encodeURIComponent(created.item.id)}/publish`, {});
			// Read back what EmDash holds.
			const now = (await client.request("GET", `/content/hosts/${encodeURIComponent(h.slug)}`)).item as Item;
			if (now.status !== "published" || !sameText(now, h) || (now.data.photo as { id?: string })?.id !== t.id) die(`${h.slug}: what EmDash stored differs from what was sent`);
			action = "created";
		}
	}
	console.log(`${h.slug}: ${action}`);
}
console.log(`media: ${target.uploads.map((u) => `${u.filename} ${u.action}`).join(", ") || "nothing to upload"}`);
