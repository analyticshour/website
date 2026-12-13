// The corrections layer: the reviewed Last Calls sheet (a CSV export) applied
// to the link records read from WordPress. Pure: no I/O.
//
// Rules (decision of Dec 12, recorded in import/README.md):
// - "Last Call?" = Y: the link belongs to a Last Call. N or blank: an ordinary link.
// - kind_override replaces the proposed kind on any row. Without one, a Y row
//   takes the proposed kind, and an N or blank row takes it only when it is
//   high confidence (else it keeps the kind WordPress gave it, if any).
// - reassign_to moves a Y row to that person's Last Call in the same episode.
//   On an N or blank row, or when the name doesn't resolve, it is an error.
// - Rows with row_type "last_call (no link)" are never imported. They only say
//   which Last Call a person gave, for reassign_to.
// - A Y row's link check (status, archive copy) comes along, so the site can
//   send a dead link to its archive copy or show it as plain text.
//
// Nothing is guessed: anything unexpected is returned as an error, and the
// import stops before writing.

import { KINDS, type Kind, type LinkRecord } from "./links.ts";

export type Row = Record<string, string>;

const COLUMNS = [
	"row_id",
	"timestamp",
	"person",
	"link_label",
	"url",
	"status",
	"archive_url",
	"proposed_kind",
	"kind_confidence",
	"Last Call?",
	"kind_override",
	"reassign_to",
	"row_type",
	"last_call_id",
	"added_by",
] as const;

/** RFC 4180 CSV: quoted fields may hold commas, newlines and doubled quotes. */
export function parseCsv(text: string): Row[] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	const s = text.replace(/^﻿/, "");
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quoted) {
			if (c !== '"') field += c;
			else if (s[i + 1] === '"') {
				field += '"';
				i++;
			} else quoted = false;
		} else if (c === '"' && field === "") quoted = true;
		else if (c === ",") {
			row.push(field);
			field = "";
		} else if (c === "\n" || c === "\r") {
			if (c === "\r" && s[i + 1] === "\n") i++;
			rows.push([...row, field]);
			row = [];
			field = "";
		} else field += c;
	}
	if (quoted) throw new Error("the CSV ends inside a quoted field (is the file cut off?)");
	if (field || row.length) rows.push([...row, field]);
	const [header = [], ...body] = rows.filter((r) => r.some((f) => f.trim()));
	const missing = COLUMNS.filter((c) => !header.includes(c));
	if (missing.length) throw new Error(`the CSV has no column(s) ${missing.join(", ")}`);
	return body.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

/** A Last Call with at least one link. `number` is the N of "#307-LC3". */
export type LastCallRecord = { number: number; giver: string; role: "host" | "guest"; timestamp: string };
/** What the sheet says about one link, keyed by episode number and link position. */
export type ReviewedLink = { kind: Kind | null; lastCall: number | null; addedBy: string; status: string; archiveUrl: string };
export type Reviewed = {
	lastCalls: Map<number, LastCallRecord[]>;
	links: Map<string, ReviewedLink>;
	stats: { rows: number; yes: number; no: number; blank: number; noLink: number; overrides: number; reassigned: number };
};

export const linkKey = (episode: number, position: number) => `${episode}/${position}`;

const ROW_ID = /^#0*(\d+)-(?:L(\d+)|LC(\d+)-nolink)$/;
const LAST_CALL_ID = /^#0*(\d+)-LC(\d+)$/;
const PERSON = /^(.+?)\s*\((host|guest)\)$/;
const NO_LINK = "last_call (no link)";
const same = (a: string, b: string) => a.localeCompare(b, "en", { sensitivity: "base" }) === 0;

/**
 * Check every row against the rules and the WordPress links, and turn the
 * sheet into records. `source` holds each numbered episode's links.
 */
export function readReview(rows: Row[], source: Map<number, LinkRecord[]>): { reviewed: Reviewed; errors: string[] } {
	const errors: string[] = [];
	const links: Reviewed["links"] = new Map();
	const stats = { rows: rows.length, yes: 0, no: 0, blank: 0, noLink: 0, overrides: 0, reassigned: 0 };

	// Every Last Call the sheet knows, with or without a link: who gave it, and when.
	const known = new Map<number, Map<number, LastCallRecord>>();
	for (const r of rows) {
		if (!r.last_call_id) continue;
		const id = LAST_CALL_ID.exec(r.last_call_id);
		const person = PERSON.exec(r.person);
		if (!id || !person) {
			errors.push(`${r.row_id}: can't read the Last Call "${r.last_call_id}" given by "${r.person}"`);
			continue;
		}
		const [episode, number] = [Number(id[1]), Number(id[2])];
		const call = { number, giver: person[1], role: person[2] as "host" | "guest", timestamp: r.timestamp };
		const inEpisode = known.get(episode) ?? new Map<number, LastCallRecord>();
		known.set(episode, inEpisode);
		const before = inEpisode.get(number);
		if (before && (before.giver !== call.giver || before.role !== call.role)) errors.push(`${r.row_id}: ${r.last_call_id} is given by ${call.giver} here and by ${before.giver} in another row`);
		else if (!before) inEpisode.set(number, call);
	}

	const seen = new Set<string>();
	const used = new Map<number, Set<number>>();
	for (const r of rows) {
		const fail = (msg: string) => errors.push(`${r.row_id || "(no row_id)"}: ${msg}`);
		const id = ROW_ID.exec(r.row_id);
		if (!id) {
			fail("unknown row_id");
			continue;
		}
		if (seen.has(r.row_id)) fail("row_id appears more than once");
		seen.add(r.row_id);

		const answer = r["Last Call?"].toUpperCase();
		if (!["Y", "N", ""].includes(answer)) fail(`"Last Call?" is "${r["Last Call?"]}", expected Y, N or blank`);
		const yes = answer === "Y";
		if (r.reassign_to && !yes) fail(`reassign_to is "${r.reassign_to}" but "Last Call?" is ${answer || "blank"}; it only works on Y rows`);
		if (r.kind_override && !(KINDS as readonly string[]).includes(r.kind_override)) fail(`kind_override "${r.kind_override}" is not one of ${KINDS.join(", ")}`);

		if ((r.row_type === NO_LINK) !== Boolean(id[3])) fail(`row_id and row_type "${r.row_type}" disagree`);
		if (r.row_type === NO_LINK) {
			stats.noLink++;
			if (yes) fail("a Last Call with no link can't be imported; add the link to the show notes or clear the Y");
			continue;
		}
		stats[yes ? "yes" : answer === "N" ? "no" : "blank"]++;

		const episode = Number(id[1]);
		const position = Number(id[2]);
		const link = source.get(episode)?.find((l) => l.position === position);
		if (!link) {
			fail("WordPress has no link at this position");
			continue;
		}
		// Positions move when someone edits a links list: never put a review on another link.
		if (link.url !== r.url || link.label !== r.link_label) {
			fail(`the link at this position is now "${link.label}" (${link.url || "no url"}), the sheet has "${r.link_label}" (${r.url || "no url"})`);
			continue;
		}
		if (r.proposed_kind && !(KINDS as readonly string[]).includes(r.proposed_kind)) fail(`proposed_kind "${r.proposed_kind}" is not one of ${KINDS.join(", ")}`);
		const proposed = yes || r.kind_confidence === "high" ? r.proposed_kind : "";
		const kind = ((r.kind_override || proposed) as Kind | "") || link.kind;
		if (r.kind_override) stats.overrides++;

		let lastCall: number | null = null;
		if (yes) {
			const lc = LAST_CALL_ID.exec(r.last_call_id);
			if (!lc || Number(lc[1]) !== episode) fail(`"Last Call?" is Y but last_call_id is "${r.last_call_id}"`);
			else lastCall = Number(lc[2]);
			if (r.reassign_to) {
				const who = PERSON.exec(r.reassign_to);
				const name = who?.[1] ?? r.reassign_to;
				const matches = [...(known.get(episode)?.values() ?? [])].filter((c) => same(c.giver, name) && (!who || c.role === who[2]));
				if (matches.length !== 1) {
					fail(`reassign_to "${r.reassign_to}" matches ${matches.length || "no"} Last Call${matches.length === 1 ? "" : "s"} in this episode (it has: ${[...(known.get(episode)?.values() ?? [])].map((c) => c.giver).join(", ") || "none"})`);
					continue;
				}
				lastCall = matches[0].number;
				stats.reassigned++;
			}
			if (lastCall !== null) used.set(episode, (used.get(episode) ?? new Set<number>()).add(lastCall));
		}
		links.set(linkKey(episode, position), {
			kind,
			lastCall,
			addedBy: yes ? r.added_by : "",
			status: yes ? r.status : "",
			archiveUrl: yes ? r.archive_url : "",
		});
	}

	const lastCalls = new Map([...used].map(([episode, numbers]) => [episode, [...numbers].sort((a, b) => a - b).map((n) => known.get(episode)!.get(n)!)]));
	return { reviewed: { lastCalls, links, stats }, errors };
}
