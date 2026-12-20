// The write record: what publish/episode.ts last wrote for one episode on one
// site, kept outside the bundle (import/.work/published/<host>/<key>.json,
// gitignored) so that regenerating a bundle can't lose it. It is how the script
// knows an episode is its own (it only ever updates an entry its record names),
// and how it tells its own writes from admin edits. Pure apart from the file.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export type Child = { id: string; hash: string };
export type WriteRecord = {
	format: 1;
	site: string;
	entryId: string;
	slug: string;
	episodeNumber: number | null;
	createdAt: string;
	/** The status the script last left the entry in. */
	status: "draft" | "scheduled" | "published";
	scheduledAt: string | null;
	/** The time an earlier run's --at set, kept until --at default. */
	at?: string | null;
	/** Set while a run has taken the episode off the schedule to write; cleared when the run ends. A run that stopped partway leaves it, so the next one knows the episode was scheduled. */
	interrupted?: { scheduledAt: string } | null;
	/** The bundle folder it was last run from (how a bonus episode whose slug changed is found). */
	bundleDir?: string;
	/** Hash of what was last written, per episode field ("seo.description" and "featured_image" included). */
	fields: Record<string, string>;
	/** Term slugs the script itself put on the episode, per taxonomy. */
	terms: Record<string, string[]>;
	/** Records the script made: links by position, Last Calls by giver, sponsor links by sponsor. */
	links: Record<string, Child>;
	lastCalls: Record<string, Child>;
	sponsorLinks: Record<string, Child>;
	runs: { at: string; restorePoint: string | null; result: string }[];
};

/** Stable JSON (key order doesn't matter). */
export const canon = (v: unknown): string =>
	JSON.stringify(v ?? null, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
export const hash = (v: unknown): string => createHash("sha256").update(canon(v)).digest("hex").slice(0, 32);

export type Decision = "unchanged" | "write" | "kept" | "conflict";

/**
 * What to do with one field or record, from three hashes: what the script last
 * wrote (`written`, absent the first time), what the bundle wants now and what
 * the site holds now.
 * - site already as wanted: unchanged;
 * - site still as last written (or never written, and empty): write;
 * - edited in the admin, bundle unchanged since: kept (the admin wins);
 * - edited in the admin and changed in the bundle: conflict (left alone and
 *   listed; `--force` overwrites).
 */
export function decide(written: string | undefined, wanted: string, site: string, siteEmpty: boolean): Decision {
	if (site === wanted) return "unchanged";
	if (written === undefined) return siteEmpty ? "write" : "conflict";
	if (site === written) return "write";
	return wanted === written ? "kept" : "conflict";
}

export function recordKey(episodeNumber: number | null, slug: string): string {
	return episodeNumber === null ? `bonus-${slug}` : `episode-${episodeNumber}`;
}

export function recordPath(root: string, host: string, key: string): string {
	return join(root, host, `${key}.json`);
}

export function readRecord(path: string): WriteRecord | null {
	if (!existsSync(path)) return null;
	const r = JSON.parse(readFileSync(path, "utf8")) as WriteRecord;
	if (r.format !== 1 || !r.entryId) throw new Error(`${path} is not a write record`);
	return r;
}

/** Written whole and then renamed, so an interrupted run never leaves half a record. */
export function saveRecord(path: string, r: WriteRecord) {
	mkdirSync(dirname(path), { recursive: true });
	const tmp = `${path}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(r, null, "\t")}\n`);
	renameSync(tmp, path);
}
