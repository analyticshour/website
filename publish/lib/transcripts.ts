// Replacing the transcripts of imported episodes (#20; decision 0007): reading a
// batch, and the checks on each episode. Pure: no I/O.

import { createHash } from "node:crypto";
import { transcriptBlocks } from "./bundle.ts";

export type Block = Record<string, unknown>;
type Common = {
	number: number;
	/** `fingerprint` of the transcript this one was compared with. The site must still hold it. */
	replaces: string;
	/** Tim said a transcript edited by hand since the import may be replaced. */
	edited_ok?: boolean;
};
/** A new transcript, in the batch folder as NNN.txt. `other_episode`: the old one was another episode's, so it is expected to share nothing. */
export type Replace = Common & {
	/** How much the new words differ from the old, for the log. */
	difference_pct: number;
	other_episode?: boolean;
};
/** The old transcript with some words put right. */
export type Fix = Common & { fix: [string, string][] };
export type Batch = { format: 1; approved: string; episodes: (Replace | Fix)[] };

export const isFix = (e: Replace | Fix): e is Fix => "fix" in e;
export const fileOf = (n: number) => `${String(n).padStart(3, "0")}.txt`;

/**
 * The day of the last import, Dec 18, from its start: a transcript whose words changed since then
 * counts as edited in the admin. If that import itself changed one, it is refused too, and someone looks.
 */
export const IMPORTED = "2026-12-18T00:00:00Z";
export const MAX_EPISODES = 50;
const MIN_WORDS = 1000;
/** Two transcripts of one recording share well over half of their five-word runs; two episodes, almost none. */
export const SAME_RECORDING = 0.2;

/** Problems with a batch.json, or none. */
export function batchProblems(b: any): string[] {
	const out: string[] = [];
	if (!b || typeof b !== "object" || b.format !== 1) return ["format must be 1"];
	const extra = Object.keys(b).filter((k) => !["format", "approved", "episodes"].includes(k));
	if (extra.length) out.push(`unknown key ${extra.join(", ")}`);
	if (typeof b.approved !== "string" || !b.approved.trim()) out.push(`approved must say when Tim approved the batch's corrections`);
	if (!Array.isArray(b.episodes) || !b.episodes.length) return [...out, "episodes must be a list with at least one episode"];
	if (b.episodes.length > MAX_EPISODES) out.push(`${b.episodes.length} episodes; at most ${MAX_EPISODES} in a batch`);
	const seen = new Set<number>();
	for (const [i, e] of b.episodes.entries()) {
		if (!e || typeof e !== "object") {
			out.push(`episode ${i + 1} is not an object`);
			continue;
		}
		const at = `#${e.number ?? "?"}`;
		if (!Number.isInteger(e.number) || e.number < 1) out.push(`episode ${i + 1}: number must be a whole number`);
		if (seen.has(e.number)) out.push(`${at} is listed twice`);
		seen.add(e.number);
		if (!/^[0-9a-f]{32}$/.test(e.replaces ?? "")) out.push(`${at}: replaces must be a fingerprint`);
		if ("fix" in e ? e.difference_pct !== undefined : !(typeof e.difference_pct === "number" && e.difference_pct >= 0 && e.difference_pct <= 100)) out.push(`${at}: ${"fix" in e ? "difference_pct doesn't go with fix" : "difference_pct must be a number from 0 to 100"}`);
		for (const k of ["edited_ok", "other_episode"]) if (e[k] !== undefined && typeof e[k] !== "boolean") out.push(`${at}: ${k} must be true or false`);
		if ("fix" in e && "other_episode" in e) out.push(`${at}: fix and other_episode don't go together`);
		if ("fix" in e && !(Array.isArray(e.fix) && e.fix.length && e.fix.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "string" && x.trim())))) out.push(`${at}: fix must be a list of [wrong, right]`);
		const odd = Object.keys(e).filter((k) => !["number", "replaces", "edited_ok", "difference_pct", "other_episode", "fix"].includes(k));
		if (odd.length) out.push(`${at}: unknown key ${odd.join(", ")}`);
	}
	return out;
}

const spans = (b: Block) => (Array.isArray(b.children) ? (b.children as { text?: unknown }[]) : []);
/** The transcript's text, a line per block. */
export const textOf = (blocks: unknown): string =>
	Array.isArray(blocks) ? blocks.map((b) => spans(b as Block).map((s) => (typeof s.text === "string" ? s.text : "")).join("")).join("\n") : "";
/** Stays the same when only spacing, punctuation, capitals or formatting change. The Mini's process.py makes the same one from the public page. */
export const fingerprint = (text: string): string => createHash("sha256").update(text.toLowerCase().replace(/[^a-z0-9]/g, "")).digest("hex").slice(0, 32);

const wordsOf = (text: string) => text.replace(/^[\d:.]+ \| [^:|\n]+:/gm, "").toLowerCase().replace(/['’]/g, "").match(/[a-z0-9]+/g) ?? [];
/** The share of the shorter text's five-word runs that the other has too. */
export function shared(a: string, b: string): number {
	const runs = (t: string) => {
		const w = wordsOf(t);
		return new Set(w.slice(4).map((_, i) => w.slice(i, i + 5).join(" ")));
	};
	const [x, y] = [runs(a), runs(b)].sort((p, q) => p.size - q.size);
	return x.size ? [...x].filter((r) => y.has(r)).length / x.size : 0;
}

/** A new transcript's blocks; throws when it doesn't look like a finished transcript. */
export function newTranscript(text: string): Block[] {
	const blocks = transcriptBlocks(text) as Block[];
	const n = wordsOf(text).length;
	if (n < MIN_WORDS) throw new Error(`only ${n} words`);
	const unnamed = text.match(/\| (SPEAKER_\w+):/);
	if (unnamed) throw new Error(`a speaker has no name (${unnamed[1]})`);
	let last = -1;
	for (const b of blocks) {
		const label = String(spans(b)[0].text);
		const [h, m, s] = label.split(" | ")[0].split(":").map(Number);
		const at = h * 3600 + m * 60 + s;
		if (at < last) throw new Error(`the times go backwards at ${label}`);
		last = at;
	}
	return blocks;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The same blocks with whole words replaced, and how many. A pair that matches nothing throws. */
export function fixWords(blocks: Block[], pairs: [string, string][]): { blocks: Block[]; count: number } {
	let out = structuredClone(blocks);
	let count = 0;
	for (const [wrong, right] of pairs) {
		const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped(wrong)}(?![\\p{L}\\p{N}_])`, "gu");
		let n = 0;
		for (const b of out) for (const s of spans(b)) if (typeof s.text === "string") s.text = s.text.replace(re, () => (n++, right));
		if (!n) throw new Error(`"${wrong}" isn't in the transcript`);
		count += n;
	}
	return { blocks: out, count };
}

/** Whether the site's transcript is the saved old one with these fixes: an earlier run did it. */
export const alreadyFixed = (saved: Block[], pairs: [string, string][], now: string): boolean => {
	const before = textOf(saved);
	return now !== before && now === textOf(fixWords(saved, pairs).blocks);
};

/** EmDash's dates may come without a zone ("2026-12-18 20:00:00"); they are UTC. */
const utc = (s: string) => Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s.replace(" ", "T")}Z`);
/** When the transcript last changed after the import, from the episode's revisions; null if it didn't. */
export function editedAt(revisions: { createdAt: string; data?: Record<string, unknown> }[]): string | null {
	const sorted = revisions.filter((r) => r.data && "transcript" in r.data).sort((a, b) => utc(a.createdAt) - utc(b.createdAt));
	let found: string | null = null;
	for (let i = 1; i < sorted.length; i++) {
		if (utc(sorted[i].createdAt) >= utc(IMPORTED) && textOf(sorted[i].data!.transcript) !== textOf(sorted[i - 1].data!.transcript)) found = sorted[i].createdAt;
	}
	return found;
}
