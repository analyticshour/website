// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { WriteRecord } from "./record.ts";
import { d1Ids, d1Run, inline, storeOver } from "./store.ts";

// The table as schema/2026-12-20-create-publish-records.sh makes it.
const ddl = /CREATE TABLE IF NOT EXISTS publish_records \([\s\S]*?\n\);/.exec(readFileSync(new URL("../../schema/2026-12-20-create-publish-records.sh", import.meta.url), "utf8"))![0];
function memoryStore() {
	const db = new DatabaseSync(":memory:");
	db.exec(ddl);
	return storeOver(async (sql, params) => db.prepare(sql).all(...params) as Record<string, unknown>[], "memory");
}
const rec = (over: Partial<WriteRecord> = {}): WriteRecord => ({ format: 1, site: "https://analyticshour.io", entryId: "01X", slug: "314-x", episodeNumber: 314, createdAt: "", status: "draft", scheduledAt: null, fields: {}, terms: {}, links: {}, lastCalls: {}, sponsorLinks: {}, runs: [], ...over });

test("records round-trip, and a put replaces", async () => {
	const s = memoryStore();
	assert.equal(await s.get("episode-314"), null);
	await s.put("episode-314", rec());
	await s.put("episode-314", rec({ status: "scheduled" }));
	assert.equal((await s.get("episode-314"))?.status, "scheduled");
});

test("bonus records list by prefix, and move to a new key", async () => {
	const s = memoryStore();
	await s.put("bonus-a_b", rec({ entryId: "01A", episodeNumber: null }));
	await s.put("bonus-c", rec({ entryId: "01C", episodeNumber: null }));
	await s.put("episode-1", rec());
	assert.deepEqual((await s.list("bonus-")).map((r) => r.key), ["bonus-a_b", "bonus-c"]);
	assert.deepEqual((await s.list("bonus-a_")).map((r) => r.key), ["bonus-a_b"]); // _ is literal
	await s.rename("bonus-c", "bonus-d");
	assert.equal(await s.get("bonus-c"), null);
	assert.equal((await s.get("bonus-d"))?.entryId, "01C");
});

test("the table refuses other keys", async () => {
	await assert.rejects(memoryStore().put("whatever", rec()));
});

test("inline quotes parameters for wrangler's --command", () => {
	assert.equal(inline("SELECT ? , ?", ["it's", null]), "SELECT 'it''s' , NULL");
	assert.throws(() => inline("SELECT ?", []));
	assert.throws(() => inline("SELECT 1", ["x"]));
});

test("d1Run: the API request, its answer, and retries", async () => {
	const seen: { url: string; auth: string; body: { sql: string; params: unknown[] } }[] = [];
	const answers: (() => Response)[] = [
		() => { throw new TypeError("fetch failed"); },
		() => new Response(JSON.stringify({ success: false, errors: [{ message: "busy" }] }), { status: 503 }),
		() => new Response(JSON.stringify({ success: true, result: [{ results: [{ record: JSON.stringify(rec()) }] }] })),
		() => new Response(JSON.stringify({ success: false, errors: [{ message: "no such table: publish_records" }] }), { status: 400 }),
	];
	const fake = (async (url: string, init: RequestInit) => {
		seen.push({ url, auth: String((init.headers as Record<string, string>).Authorization), body: JSON.parse(String(init.body)) });
		return answers.shift()!();
	}) as unknown as typeof fetch;
	const s = storeOver(d1Run("acct", "db-id", "aph-site-staging", "tok", fake, 1), "D1");
	assert.equal((await s.get("episode-314"))?.entryId, "01X"); // after a network error and a 503
	assert.equal(seen.length, 3);
	assert.equal(seen[0].url, "https://api.cloudflare.com/client/v4/accounts/acct/d1/database/db-id/query");
	assert.equal(seen[0].auth, "Bearer tok");
	assert.deepEqual(seen[0].body, { sql: "SELECT record FROM publish_records WHERE key = ?", params: ["episode-314"] });
	await assert.rejects(s.get("episode-1"), /no such table/); // a 400 isn't retried
	assert.equal(seen.length, 4);
});

test("d1Ids finds each database in site/wrangler.jsonc", () => {
	const siteDir = new URL("../../site", import.meta.url).pathname.replaceAll("%20", " ");
	const [staging, production] = ["aph-site-staging", "aph-production"].map((n) => d1Ids(siteDir, n));
	assert.notEqual(staging.databaseId, production.databaseId);
	assert.throws(() => d1Ids(siteDir, "nope"), /no account id or D1 database nope/);
});
