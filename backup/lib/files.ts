// The site's media files (R2), read and written through Cloudflare's API.

import { type Dirent, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export type Bucket = { accountId: string; name: string; token: string; fetcher?: typeof fetch; waitMs?: number };
export type Stored = { key: string; size: number };

/** One API call and its whole answer, tried again after a dropped connection, a 429 or a 5xx. */
async function call(b: Bucket, path: string, init: RequestInit = {}): Promise<Buffer> {
	for (let attempt = 0; ; attempt++) {
		let problem: string;
		let wait = (b.waitMs ?? 2000) * 2 ** attempt;
		try {
			const res = await (b.fetcher ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${b.accountId}/r2/buckets/${b.name}/objects${path}`, {
				...init,
				headers: { ...init.headers, Authorization: `Bearer ${b.token}` },
				signal: AbortSignal.timeout(120_000),
			});
			const body = Buffer.from(await res.arrayBuffer());
			if (res.ok) return body;
			problem = `HTTP ${res.status}`;
			if (res.status !== 429 && res.status < 500) attempt = 3;
			// Over the API's rate limit, Cloudflare says how long to stay away (up to five minutes).
			wait = Math.max(wait, Math.min(Number(res.headers.get("retry-after")) || 0, 330) * 1000);
		} catch (e: any) {
			problem = e.message;
		}
		if (attempt >= 3) throw new Error(`R2 ${b.name}: ${problem}`);
		await new Promise((r) => setTimeout(r, wait));
	}
}

const keyPath = (key: string) => `/${key.split("/").map(encodeURIComponent).join("/")}`;

/** Every file in the bucket but EmDash's own backups. */
export async function listFiles(b: Bucket): Promise<Stored[]> {
	const out: Stored[] = [];
	let cursor = "";
	do {
		const body = JSON.parse((await call(b, `?per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)).toString()) as {
			result: Stored[];
			result_info?: { cursor?: string; is_truncated?: boolean };
		};
		for (const { key, size } of body.result) if (!key.startsWith("backups/")) out.push({ key, size: Number(size) });
		const next = body.result_info?.is_truncated ? (body.result_info.cursor ?? "") : "";
		if (body.result_info?.is_truncated && (!next || next === cursor)) throw new Error(`R2 ${b.name}: the list of files stopped partway`);
		cursor = next;
	} while (cursor);
	return out;
}

/** Where a file goes. A key that would leave the folder is refused. */
export function placeFor(folder: string, key: string): string {
	const path = resolve(folder, key);
	if (!path.startsWith(resolve(folder) + sep)) throw new Error(`a file in R2 has an unsafe name: ${JSON.stringify(key)}`);
	return path;
}

const sizeAt = (path: string) => statSync(path, { throwIfNoEntry: false })?.size;

/** An older copy of a file that changed, kept beside the new one. */
const REPLACED = /\.replaced-\d{4}-\d{2}-\d{2}$/;

/**
 * Downloads what the folder doesn't have yet, or has at another size (the old copy is kept
 * under another name). Deletes nothing. A file that fails doesn't stop the others.
 */
export async function copyFiles(b: Bucket, folder: string, date: string): Promise<{ total: number; copied: number; failed: string[] }> {
	const files = await listFiles(b);
	if (!files.length) throw new Error(`R2 ${b.name}: no files listed`);
	let copied = 0;
	const failed: string[] = [];
	for (const f of files) {
		try {
			const path = placeFor(folder, f.key);
			const have = sizeAt(path);
			if (have === f.size) continue;
			const data = await call(b, keyPath(f.key));
			if (data.length !== f.size) throw new Error(`got ${data.length} of ${f.size} bytes`);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(`${path}.partial`, data);
			if (have !== undefined && sizeAt(`${path}.replaced-${date}`) === undefined) renameSync(path, `${path}.replaced-${date}`);
			renameSync(`${path}.partial`, path);
			copied++;
		} catch (e: any) {
			failed.push(`${f.key}: ${e.message}`);
		}
	}
	return { total: files.length, copied, failed };
}

/** Puts back the files the bucket doesn't have. Overwrites and deletes nothing. */
export async function putBack(b: Bucket, folder: string, typeOf: (key: string) => string | undefined, dry: boolean): Promise<string[]> {
	const there = new Set((await listFiles(b)).map((f) => f.key));
	const missing = (readdirSync(folder, { recursive: true, withFileTypes: true }) as Dirent[])
		.filter((f) => f.isFile() && !f.name.startsWith(".") && !f.name.endsWith(".partial") && !REPLACED.test(f.name))
		.map((f) => relative(folder, join(f.parentPath, f.name)).split(sep).join("/"))
		.filter((key) => !there.has(key))
		.sort();
	if (!dry) {
		for (const key of missing) await call(b, keyPath(key), { method: "PUT", headers: { "Content-Type": typeOf(key) ?? "application/octet-stream" }, body: readFileSync(join(folder, key)) });
	}
	return missing;
}
