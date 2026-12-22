// Where the write records live (lib/record.ts): the site's own D1 database, in the
// publish_records table (schema/2026-12-20-create-publish-records.sh; Tim, Dec 20).
// One row per episode, keyed "episode-314" or "bonus-<slug>". Kept with the
// content it describes, so a D1 restore point takes both back together.
//
// lib/episode-columns.ts uses the same ways of running SQL.
// Staging and production go through Cloudflare's D1 API with the restore-point
// token; local goes through `wrangler d1 execute --local` (wrangler dev's copy).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { WriteRecord } from "./record.ts";

export type StoredRecord = { key: string; record: WriteRecord };
export interface RecordStore {
	/** Where the records are, for messages. */
	readonly where: string;
	get(key: string): Promise<WriteRecord | null>;
	list(prefix: string): Promise<StoredRecord[]>;
	put(key: string, r: WriteRecord): Promise<void>;
	/** Moves a record to a new key (a bonus episode whose slug changed). */
	rename(from: string, to: string): Promise<void>;
}

export const TABLE = "publish_records";

function parse(key: string, json: string): WriteRecord {
	const r = JSON.parse(json) as WriteRecord;
	if (r.format !== 1 || !r.entryId) throw new Error(`${TABLE} row ${key} is not a write record`);
	return r;
}

export type Run = (sql: string, params: (string | null)[]) => Promise<Record<string, unknown>[]>;

/** A store over any way of running SQL with ? parameters (the tests use node:sqlite). */
export function storeOver(run: Run, where: string): RecordStore {
	const like = (prefix: string) => `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
	return {
		where,
		async get(key) {
			const rows = await run(`SELECT record FROM ${TABLE} WHERE key = ?`, [key]);
			return rows.length ? parse(key, String(rows[0].record)) : null;
		},
		async list(prefix) {
			const rows = await run(`SELECT key, record FROM ${TABLE} WHERE key LIKE ? ESCAPE '\\' ORDER BY key`, [like(prefix)]);
			return rows.map((r) => ({ key: String(r.key), record: parse(String(r.key), String(r.record)) }));
		},
		async put(key, r) {
			await run(
				`INSERT INTO ${TABLE} (key, entry_id, record, updated_at) VALUES (?, ?, ?, ?)
				 ON CONFLICT (key) DO UPDATE SET entry_id = excluded.entry_id, record = excluded.record, updated_at = excluded.updated_at`,
				[key, r.entryId, JSON.stringify(r), new Date().toISOString()],
			);
		},
		async rename(from, to) {
			await run(`UPDATE ${TABLE} SET key = ? WHERE key = ?`, [to, from]);
		},
	};
}

/** Staging and production: Cloudflare's D1 API. The token is the D1 restore-point token, never printed. */
export function d1Run(accountId: string, databaseId: string, databaseName: string, token: string, fetcher: typeof fetch = fetch, waitMs = 1000): Run {
	// Each statement is safe to repeat (a read, an upsert of the same row, a rename that then matches
	// nothing, the episode columns' same values again), so a network error, a timeout, a 429 or a 5xx
	// is retried, three more times with backoff.
	const run: Run = async (sql, params) => {
		for (let attempt = 0; ; attempt++) {
			try {
				return await once(sql, params);
			} catch (e: any) {
				if (attempt >= 3 || !e.transient) throw e;
				await new Promise((r) => setTimeout(r, waitMs * 2 ** attempt));
			}
		}
	};
	const once: Run = async (sql, params) => {
		let res: Response;
		try {
			res = await fetcher(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`, {
			method: "POST",
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: JSON.stringify({ sql, params }),
			signal: AbortSignal.timeout(30_000),
		});
		} catch (e: any) {
			throw Object.assign(new Error(`D1 ${databaseName}: ${e.message}`), { transient: true });
		}
		const body = (await res.json().catch(() => null)) as { success?: boolean; errors?: { message?: string }[]; result?: { results?: Record<string, unknown>[] }[] } | null;
		if (res.ok && body === null) throw Object.assign(new Error(`D1 ${databaseName}: HTTP ${res.status}, the answer was cut off`), { transient: true });
		if (!res.ok || !body?.success)
			throw Object.assign(new Error(`D1 ${databaseName}: HTTP ${res.status} ${body?.errors?.map((e) => e.message).join("; ") ?? ""}`.trim()), {
				transient: res.status === 429 || res.status >= 500,
			});
		return body.result?.[0]?.results ?? [];
	};
	return run;
}

/** A D1 database's ids, from site/wrangler.jsonc. */
export function d1Ids(siteDir: string, name: string): { accountId: string; databaseId: string } {
	const cfg = readFileSync(resolve(siteDir, "wrangler.jsonc"), "utf8");
	const accountId = /"account_id":\s*"([0-9a-f]{32})"/.exec(cfg)?.[1];
	const databaseId = new RegExp(`"database_name":\\s*"${name}",\\s*"database_id":\\s*"([0-9a-f-]{36})"`).exec(cfg)?.[1];
	if (!accountId || !databaseId) throw new Error(`site/wrangler.jsonc has no account id or D1 database ${name}`);
	return { accountId, databaseId };
}

/** A D1 Time Travel bookmark for the database as it is now; null if wrangler gives none. */
export function restorePointOf(siteDir: string, name: string, token: string): string | null {
	const out = spawnSync("npx", ["--no-install", "wrangler", "d1", "time-travel", "info", name], { cwd: siteDir, encoding: "utf8", env: { ...process.env, CLOUDFLARE_API_TOKEN: token } });
	return /bookmark is '([0-9a-f-]+)'/.exec(`${out.stdout}${out.stderr}`)?.[1] ?? null;
}

/** SQL text for wrangler's --command, which takes no parameters: each ? becomes a quoted literal. */
export function inline(sql: string, params: (string | null)[]): string {
	let i = 0;
	const out = sql.replace(/\?/g, () => {
		if (i >= params.length) throw new Error("more ? than parameters");
		const p = params[i++];
		return p === null ? "NULL" : `'${p.replace(/'/g, "''")}'`;
	});
	if (i !== params.length) throw new Error("more parameters than ?");
	return out;
}

/** Local: wrangler dev's database, through wrangler (slow, but only for trying the script out). */
export function localRun(siteDir: string, databaseName: string): Run {
	return async (sql, params) => {
		const out = spawnSync("npx", ["--no-install", "wrangler", "d1", "execute", databaseName, "--local", "--json", "--command", inline(sql, params)], {
			cwd: siteDir,
			encoding: "utf8",
			env: { ...process.env, NODE_NO_WARNINGS: "1" },
			maxBuffer: 64 * 1024 * 1024,
		});
		if (out.status !== 0) throw new Error(`wrangler d1 execute ${databaseName} --local failed: ${(out.stderr || out.stdout).trim().split("\n").slice(-3).join(" ")}`);
		const parsed = JSON.parse(out.stdout) as { results?: Record<string, unknown>[] }[];
		return parsed[0]?.results ?? [];
	};
}
