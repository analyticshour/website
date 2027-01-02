// Copies a D1 database, row by row, into a local SQLite file, and turns such a file
// back into SQL that D1 can import. Used by ../backup.ts and ../restore.ts.
//
// Why not `wrangler d1 export`: it refuses a database with search (FTS5) tables, and
// D1 answers nothing while an export runs. Reading pages of rows blocks nothing.
// The copy takes a minute or so, so an edit made meanwhile may be only partly in it.

import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Run } from "../../publish/lib/store.ts";

type Value = string | number | null | Uint8Array;
type Row = Record<string, Value>;
type Thing = { type: string; name: string; tbl_name: string; sql: string | null };

/** In the copy only: the search tables, indexes, triggers and views, as SQL for a restore. */
export const OBJECTS = "_backup_objects";
const ROWID = "__backup_rowid";
/** How much text to ask for at a time. D1 refuses an answer over 50 MB. */
const PAGE_CHARS = 4_000_000;
const MAX_PAGE_ROWS = 2000;

export const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
const isVirtual = (t: Thing) => /^\s*CREATE\s+VIRTUAL\s+TABLE/i.test(t.sql ?? "");

/** What to copy: real tables; and the SQL of everything a restore makes again. */
export function sortSchema(all: Thing[]): { tables: Thing[]; objects: Thing[] } {
	const virtual = all.filter((t) => t.type === "table" && isVirtual(t)).map((t) => t.name);
	// SQLite's and Cloudflare's own tables, and the ones behind each search table.
	const internal = (name: string) => /^(sqlite_|_cf_)/.test(name) || virtual.some((v) => ["data", "idx", "content", "docsize", "config"].some((s) => name === `${v}_${s}`));
	const mine = all.filter((t) => t.sql && !internal(t.name) && !internal(t.tbl_name));
	const tables = mine.filter((t) => t.type === "table" && !isVirtual(t));
	const odd = tables.find((t) => /\)[^)]*\bWITHOUT\s+ROWID\b[^)]*$/i.test(t.sql!));
	if (odd) throw new Error(`table ${odd.name} is WITHOUT ROWID, which this copy can't page through`);
	return { tables, objects: mine.filter((t) => !tables.includes(t)) };
}

/** A value as D1's API gives it. Blobs come as arrays of bytes. */
function fromD1(v: unknown, where: string): Value {
	if (v === null || typeof v === "string") return v;
	if (typeof v === "number") {
		if (Number.isInteger(v) && !Number.isSafeInteger(v)) throw new Error(`${where}: a whole number too large to copy exactly`);
		return v;
	}
	if (Array.isArray(v) && v.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)) return Uint8Array.from(v as number[]);
	throw new Error(`${where}: a value of an unexpected kind (${typeof v})`);
}

const sizeOf = (row: Record<string, unknown>) => Object.values(row).reduce<number>((n, v) => n + (typeof v === "string" ? v.length : Array.isArray(v) ? v.length * 4 : 8), 0);

/** Copies every table into `file` (a new one) and checks it. Returns each table's rows. */
export async function copyDatabase(run: Run, file: string): Promise<Map<string, number>> {
	const { tables, objects } = sortSchema((await run("SELECT type, name, tbl_name, sql FROM sqlite_master", [])) as unknown as Thing[]);
	if (!tables.length) throw new Error("the database has no tables");
	const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
	const rows = new Map<string, number>();
	try {
		for (const t of tables) {
			db.exec(t.sql!);
			const before = Number((await run(`SELECT count(*) AS n FROM ${q(t.name)}`, []))[0].n);
			const columns = (db.prepare(`PRAGMA table_xinfo(${q(t.name)})`).all() as { name: string; hidden: number }[]).filter((c) => !c.hidden).map((c) => c.name);
			const insert = db.prepare(`INSERT INTO ${q(t.name)} (rowid, ${columns.map(q).join(", ")}) VALUES (?${", ?".repeat(columns.length)})`);
			let after: number | null = null;
			let limit = 20;
			let largest = 1;
			let n = 0;
			for (;;) {
				let page: Record<string, unknown>[];
				try {
					page = await run(`SELECT rowid AS ${ROWID}, ${columns.map(q).join(", ")} FROM ${q(t.name)} ${after === null ? "" : `WHERE rowid > ${after} `}ORDER BY rowid LIMIT ${limit}`, []);
				} catch (e: any) {
					if (limit === 1 || !/maximum response size|too large/i.test(e.message)) throw e;
					limit = Math.ceil(limit / 2);
					continue;
				}
				db.exec("BEGIN");
				for (const row of page) {
					after = fromD1(row[ROWID], t.name) as number;
					insert.run(after, ...columns.map((c) => fromD1(row[c], `${t.name}.${c}`)));
					largest = Math.max(largest, sizeOf(row));
				}
				db.exec("COMMIT");
				n += page.length;
				if (page.length < limit) break;
				limit = Math.min(MAX_PAGE_ROWS, Math.max(1, Math.floor(PAGE_CHARS / largest)));
			}
			// A few rows may go while the copy runs; more than that is a copy gone wrong.
			if (n < before - Math.max(20, before * 0.02)) throw new Error(`${t.name}: copied ${n} of ${before} rows`);
			rows.set(t.name, n);
		}
		db.exec(`CREATE TABLE ${OBJECTS} (type TEXT, name TEXT, tbl_name TEXT, sql TEXT)`);
		const keep = db.prepare(`INSERT INTO ${OBJECTS} VALUES (?, ?, ?, ?)`);
		for (const o of objects) keep.run(o.type, o.name, o.tbl_name, o.sql);
	} finally {
		db.close();
	}
	checkCopy(file);
	return rows;
}

/** Opens a finished copy as a restore would. Throws if it is damaged or isn't the site's database. */
export function checkCopy(file: string): { publicEpisodes: number } {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		const { integrity_check: ok } = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
		if (ok !== "ok") throw new Error(`the copy is damaged: ${ok}`);
		const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n);
		const publicEpisodes = count("SELECT count(*) AS n FROM ec_episodes WHERE status = 'published' AND deleted_at IS NULL");
		if (!publicEpisodes) throw new Error("the copy has no published episodes");
		if (!count("SELECT count(*) AS n FROM revisions")) throw new Error("the copy has no revisions");
		if (!count(`SELECT count(*) AS n FROM ${OBJECTS}`)) throw new Error("the copy has no indexes");
		return { publicEpisodes };
	} finally {
		db.close();
	}
}

// ---------------------------------------------------------------------------
// Back into SQL

/** D1 takes statements up to 100,000 bytes; longer text goes in pieces. */
const PIECE_BYTES = 60_000;
const bytes = (s: string) => Buffer.byteLength(s);

function literal(v: Value): string {
	if (v === null) return "NULL";
	if (typeof v === "number") return Object.is(v, -0) ? "0" : String(v);
	if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString("hex")}'`;
	if (v.includes("\0")) return `CAST(X'${Buffer.from(v).toString("hex")}' AS TEXT)`;
	return `'${v.replaceAll("'", "''")}'`;
}

/** Cuts text into pieces whose literals are at most `max` bytes, never inside a character. */
export function pieces(text: string, max = PIECE_BYTES): string[] {
	const out: string[] = [];
	let part = "";
	let size = 0;
	for (const ch of text) {
		// As it is written: a quote is doubled, and a piece with a NUL is in hex.
		const n = ch === "'" ? 2 : bytes(ch);
		if (size + n > max) {
			out.push(part);
			part = "";
			size = 0;
		}
		part += ch;
		size += n;
	}
	if (part || !out.length) out.push(part);
	return out;
}

/** The copy as SQL statements for an empty D1 database, search index included. */
export function* restoreSql(file: string): Generator<string> {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		yield "PRAGMA defer_foreign_keys=TRUE;";
		const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name <> ?").all(OBJECTS) as { name: string; sql: string }[];
		for (const t of tables) yield `${t.sql};`;
		for (const t of tables) {
			const columns = (db.prepare(`PRAGMA table_xinfo(${q(t.name)})`).all() as { name: string; hidden: number }[]).filter((c) => !c.hidden).map((c) => c.name);
			const into = `INSERT INTO ${q(t.name)} (rowid, ${columns.map(q).join(", ")}) VALUES (`;
			for (const row of db.prepare(`SELECT rowid AS ${ROWID}, ${columns.map(q).join(", ")} FROM ${q(t.name)} ORDER BY rowid`).iterate() as Iterable<Row>) {
				const later: string[] = [];
				let size = bytes(into);
				const values = columns.map((c) => {
					const v = row[c];
					let text = literal(v);
					if (size + bytes(text) > PIECE_BYTES && bytes(text) > 200) {
						if (typeof v !== "string" || v.includes("\0")) {
							if (bytes(text) > PIECE_BYTES) throw new Error(`${t.name}.${c}: a value too long for D1's import that isn't plain text`);
							later.push(`UPDATE ${q(t.name)} SET ${q(c)} = ${text} WHERE rowid = ${row[ROWID]};`);
						} else for (const p of pieces(v)) later.push(`UPDATE ${q(t.name)} SET ${q(c)} = ${q(c)} || ${literal(p)} WHERE rowid = ${row[ROWID]};`);
						text = "''";
					}
					size += bytes(text) + 2;
					return text;
				});
				yield `${into}${[row[ROWID], ...values].join(", ")});`;
				yield* later;
			}
		}
		const objects = db.prepare(`SELECT type, name, tbl_name, sql FROM ${OBJECTS}`).all() as unknown as Thing[];
		const search = objects.filter(isVirtual);
		const keepsSearch = (o: Thing) => o.type === "trigger" && search.some((s) => o.sql!.includes(s.name));
		// Search first: EmDash's trigger indexes a row when its language changes, so change it
		// and change it back while no other trigger is there.
		for (const s of search) yield `${s.sql};`;
		const searchTriggers = objects.filter(keepsSearch);
		for (const t of searchTriggers) yield `${t.sql};`;
		for (const table of new Set(searchTriggers.map((t) => t.tbl_name))) {
			yield `UPDATE ${q(table)} SET locale = locale || '~';`;
			yield `UPDATE ${q(table)} SET locale = substr(locale, 1, length(locale) - 1);`;
		}
		for (const type of ["index", "view", "trigger"]) for (const o of objects.filter((x) => x.type === type && !keepsSearch(x))) yield `${o.sql};`;
	} finally {
		db.close();
	}
}

/** Every table's rows and a fingerprint of their contents, to compare a restore with its backup. */
export function fingerprint(file: string, tables?: string[]): Map<string, string> {
	const db = new DatabaseSync(file, { readOnly: true });
	try {
		const names = tables ?? (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name <> ? ORDER BY name").all(OBJECTS) as { name: string }[]).map((t) => t.name);
		return new Map(names.map((name) => {
			const hash = createHash("sha256");
			let n = 0;
			for (const row of db.prepare(`SELECT rowid AS ${ROWID}, * FROM ${q(name)} ORDER BY rowid`).iterate() as Iterable<Row>) {
				hash.update(JSON.stringify(Object.entries(row).map(([k, v]) => [k, v instanceof Uint8Array ? Buffer.from(v).toString("hex") : v])));
				n++;
			}
			return [name, `${n} rows, ${hash.digest("hex").slice(0, 16)}`];
		}));
	} finally {
		db.close();
	}
}
