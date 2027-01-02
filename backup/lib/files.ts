// The site's media files (R2), read and written through Cloudflare's API.

import { type Dirent, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

export type Bucket = { accountId: string; name: string; token: string; fetcher?: typeof fetch; waitMs?: number };
export type Stored = { key: string; size: number };

async function call(b: Bucket, path: string, init: RequestInit = {}): Promise<Response> {
	for (let attempt = 0; ; attempt++) {
		let problem: string;
		try {
			const res = await (b.fetcher ?? fetch)(`https://api.cloudflare.com/client/v4/accounts/${b.accountId}/r2/buckets/${b.name}/objects${path}`, {
				...init,
				headers: { ...init.headers, Authorization: `Bearer ${b.token}` },
				signal: AbortSignal.timeout(120_000),
			});
			if (res.ok) return res;
			problem = `HTTP ${res.status}`;
			await res.body?.cancel();
			if (res.status !== 429 && res.status < 500) attempt = 3;
		} catch (e: any) {
			problem = e.message;
		}
		if (attempt >= 3) throw new Error(`R2 ${b.name}: ${problem}`);
		await new Promise((r) => setTimeout(r, (b.waitMs ?? 2000) * 2 ** attempt));
	}
}

const keyPath = (key: string) => `/${key.split("/").map(encodeURIComponent).join("/")}`;

/** Every file in the bucket but EmDash's own backups. */
export async function listFiles(b: Bucket): Promise<Stored[]> {
	const out: Stored[] = [];
	let cursor = "";
	do {
		const body = (await (await call(b, `?per_page=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`)).json()) as {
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

/** Downloads what the folder doesn't have yet, or has at another size. Deletes nothing. */
export async function copyFiles(b: Bucket, folder: string): Promise<{ total: number; copied: number }> {
	const files = await listFiles(b);
	if (!files.length) throw new Error(`R2 ${b.name}: no files listed`);
	let copied = 0;
	for (const f of files) {
		const path = placeFor(folder, f.key);
		if (sizeAt(path) === f.size) continue;
		const data = new Uint8Array(await (await call(b, keyPath(f.key))).arrayBuffer());
		if (data.length !== f.size) throw new Error(`${f.key}: got ${data.length} of ${f.size} bytes`);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(`${path}.partial`, data);
		renameSync(`${path}.partial`, path);
		copied++;
	}
	return { total: files.length, copied };
}

/** Puts back the files the bucket doesn't have. Overwrites and deletes nothing. */
export async function putBack(b: Bucket, folder: string, typeOf: (key: string) => string | undefined, dry: boolean): Promise<string[]> {
	const there = new Set((await listFiles(b)).map((f) => f.key));
	const missing = (readdirSync(folder, { recursive: true, withFileTypes: true }) as Dirent[])
		.filter((f) => f.isFile() && !f.name.startsWith(".") && !f.name.endsWith(".partial"))
		.map((f) => relative(folder, join(f.parentPath, f.name)).split(sep).join("/"))
		.filter((key) => !there.has(key))
		.sort();
	if (!dry) {
		for (const key of missing) await call(b, keyPath(key), { method: "PUT", headers: { "Content-Type": typeOf(key) ?? "application/octet-stream" }, body: readFileSync(join(folder, key)) });
	}
	return missing;
}
