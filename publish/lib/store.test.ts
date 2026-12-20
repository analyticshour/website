// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import type { WriteRecord } from "./record.ts";
import { inline, storeOver } from "./store.ts";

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
