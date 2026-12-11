// Step 1: stage the raw WordPress import as a scratch database.
//
// For now the raw import is the spike's EmDash database (WordPress imported
// with EmDash's own importer). This copies it to import/.work/raw.db, so the
// original is never opened for writing, and switches the copy out of WAL mode
// so it can be read on its own.
//
//   node import/stage.ts ~/aph-spike-backups/data-2026-11-30.db

import { copyFileSync, mkdirSync, realpathSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const src = process.argv[2];
if (!src) {
	console.error("usage: node import/stage.ts <path/to/raw-import.db>");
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
console.log(`staged ${srcReal}\n    -> ${dest}`);
console.log(`source sha256 ${before} (unchanged)`);
for (const c of counts) console.log(`  ${c.status}: ${c.n}`);
console.log(`next: node import/transform.ts --db ${join("import", ".work", "raw.db")} --url http://localhost:4321`);
