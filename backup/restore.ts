// Puts a backup made by backup.ts back. Steps: docs/production.md, "Backups".
//
//   node backup/restore.ts --from <copy.sqlite.gz> --sql <new.sql>
//       writes SQL for an EMPTY D1 database:
//       npx wrangler d1 execute <database> --remote --file <new.sql>   (from site/)
//   node backup/restore.ts --from <copy.sqlite.gz> --compare <database id>
//       reads that database back and compares every table with the copy
//   node backup/restore.ts --from <copy.sqlite.gz> --media <folder> --bucket <bucket> [--dry-run]
//       uploads the files the bucket doesn't have; overwrites and deletes nothing
//
// For one record or one image, no script is needed: unpack the copy (gunzip -k) and open
// it with sqlite3, or upload the file in the admin.

import { execFileSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { d1Ids, d1Run } from "../publish/lib/store.ts";
import { checkCopy, copyDatabase, fingerprint, restoreSql } from "./lib/copy.ts";
import { putBack } from "./lib/files.ts";

const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const { values: args } = parseArgs({
	options: { from: { type: "string" }, sql: { type: "string" }, compare: { type: "string" }, media: { type: "string" }, bucket: { type: "string" }, "dry-run": { type: "boolean", default: false } },
});
if (!args.from || [args.sql, args.compare, args.media].filter(Boolean).length !== 1) die("give --from <copy.sqlite.gz> and one of --sql, --compare or --media");
if (args.media && !args.bucket) die("--media needs --bucket");

const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");
const { accountId } = d1Ids(siteDir, "aph-production");
function keychain(service: string): string {
	try {
		return execFileSync("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	} catch {
		return die(`the keychain has no ${service} (docs/credentials.md)`);
	}
}

const work = mkdtempSync(join(tmpdir(), "aph-restore-"));
try {
	const file = join(work, "copy.sqlite");
	writeFileSync(file, gunzipSync(readFileSync(args.from!)), { mode: 0o600 });
	console.log(`the copy is sound: ${checkCopy(file).publicEpisodes} published episodes`);

	if (args.sql) {
		const out = openSync(args.sql, "wx", 0o600); // never over an existing file
		let n = 0;
		for (const statement of restoreSql(file)) {
			writeSync(out, `${statement}\n`);
			n++;
		}
		closeSync(out);
		console.log(`wrote ${n} statements to ${args.sql}. It holds personal data: delete it afterward`);
	} else if (args.compare) {
		const back = join(work, "back.sqlite");
		await copyDatabase(d1Run(accountId, args.compare, args.compare, keychain("aph-backup-token")), back);
		const want = fingerprint(file);
		const have = fingerprint(back);
		const wrong = [...want].filter(([table, print]) => have.get(table) !== print);
		for (const [table, print] of wrong) console.log(`  ${table}: the copy has ${print}; the database ${have.get(table) ?? "doesn't have it"}`);
		console.log(wrong.length ? `${wrong.length} of ${want.size} tables differ` : `all ${want.size} tables are the same`);
		if (wrong.length) process.exitCode = 1;
	} else {
		const db = new DatabaseSync(file, { readOnly: true });
		const types = new Map((db.prepare("SELECT storage_key, mime_type FROM media").all() as { storage_key: string; mime_type: string }[]).map((m) => [m.storage_key, m.mime_type]));
		db.close();
		const files = await putBack({ accountId, name: args.bucket!, token: keychain("aph-cloudflare-production-token") }, resolve(args.media!), (key) => types.get(key), args["dry-run"]!);
		for (const key of files) console.log(`  ${key}`);
		console.log(`${files.length} files ${args["dry-run"] ? "would be uploaded" : "uploaded"} to ${args.bucket}`);
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}
