// Step 1: stage the raw WordPress import as a scratch database.
//
// For now the raw import is the spike's EmDash database (WordPress imported
// with EmDash's own importer). This copies it to import/.work/raw.db, so the
// original is never opened for writing, and switches the copy out of WAL mode
// so it can be read on its own.
//
// With --media, it also copies the media files: the R2 state directory of the
// same scratch site (wrangler-state/v3/r2). Each media row's file is copied to
// import/.work/media/<storage_key>; the source directory is only read.
//
//   node import/stage.ts ~/aph-spike-backups/wp-import-2026-12-11/d1.sqlite \
//     --media ~/aph-spike-backups/wp-import-2026-12-11/wrangler-state/v3/r2

import { copyFileSync, mkdirSync, realpathSync, rmSync, existsSync, readdirSync, statSync } from "node:fs";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const { values: opts, positionals } = parseArgs({ allowPositionals: true, options: { media: { type: "string" } } });
const src = positionals[0];
if (!src) {
	console.error("usage: node import/stage.ts <path/to/raw-import.db> [--media <wrangler-state/v3/r2>]");
	process.exit(2);
}
const here = dirname(fileURLToPath(import.meta.url));
const dest = resolve(here, ".work", "raw.db");
const srcReal = realpathSync(src);
if (existsSync(dest) && realpathSync(dest) === srcReal) throw new Error("source and destination are the same file");

const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const before = sha(srcReal);

mkdirSync(dirname(dest), { recursive: true });
for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(dest + suffix, { force: true });
copyFileSync(srcReal, dest);

// Work on the copy only.
const db = new DatabaseSync(dest);
db.exec("PRAGMA journal_mode = DELETE");
const counts = db
	.prepare("SELECT status, COUNT(*) AS n FROM ec_posts WHERE deleted_at IS NULL GROUP BY status ORDER BY status")
	.all() as { status: string; n: number }[];
db.close();

if (sha(srcReal) !== before) throw new Error("the source database changed while staging");
if (opts.media) stageMedia(realpathSync(opts.media));
console.log(`staged ${srcReal}\n    -> ${dest}`);
console.log(`source sha256 ${before} (unchanged)`);
for (const c of counts) console.log(`  ${c.status}: ${c.n}`);
console.log(`next: node import/transform.ts --db ${join("import", ".work", "raw.db")} --url http://localhost:4321`);

/**
 * Copy every media row's file out of a miniflare R2 state directory:
 * miniflare-R2BucketObject/<id>.sqlite maps object keys to blob ids, and
 * <bucket>/blobs/<blob id> holds the bytes.
 */
function stageMedia(r2: string) {
	const metaDir = join(r2, "miniflare-R2BucketObject");
	const metaFiles = readdirSync(metaDir).filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
	const buckets = readdirSync(r2).filter((d) => !d.startsWith("miniflare-") && existsSync(join(r2, d, "blobs")));
	if (metaFiles.length !== 1 || buckets.length !== 1) throw new Error(`${r2}: expected one R2 bucket, found ${metaFiles.length} object databases and ${buckets.length} blob directories`);
	const blobs = join(r2, buckets[0], "blobs");
	// Read a copy of the object database, never the original.
	const work = resolve(here, ".work");
	const metaCopy = join(work, "r2-objects.db");
	for (const suffix of ["", "-wal", "-shm"]) {
		rmSync(metaCopy + suffix, { force: true });
		if (existsSync(join(metaDir, metaFiles[0]) + suffix)) copyFileSync(join(metaDir, metaFiles[0]) + suffix, metaCopy + suffix);
	}
	const meta = new DatabaseSync(metaCopy);
	const objects = new Map(
		(meta.prepare("SELECT key, blob_id, size FROM _mf_objects").all() as { key: string; blob_id: string; size: number }[]).map((o) => [o.key, o]),
	);
	meta.close();
	for (const suffix of ["", "-wal", "-shm"]) rmSync(metaCopy + suffix, { force: true });

	const raw = new DatabaseSync(dest, { readOnly: true });
	const media = raw.prepare("SELECT storage_key, size FROM media").all() as { storage_key: string; size: number }[];
	raw.close();
	const out = join(work, "media");
	rmSync(out, { recursive: true, force: true });
	mkdirSync(out, { recursive: true });
	const missing: string[] = [];
	let bytes = 0;
	for (const m of media) {
		const o = objects.get(m.storage_key);
		const from = o && join(blobs, o.blob_id);
		if (!o || !existsSync(from!)) {
			missing.push(m.storage_key);
			continue;
		}
		const size = statSync(from!).size;
		if (size !== o.size || (m.size != null && size !== m.size)) throw new Error(`${m.storage_key}: file is ${size} bytes, the media row says ${m.size} and R2 ${o.size}`);
		copyFileSync(from!, join(out, m.storage_key));
		bytes += size;
	}
	console.log(`media: ${media.length - missing.length} of ${media.length} files copied to ${out} (${(bytes / 2 ** 20).toFixed(0)} MB) from ${r2}`);
	if (missing.length) console.log(`media: no file for ${missing.join(", ")}`);
}
