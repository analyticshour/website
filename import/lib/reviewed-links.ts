// The corrections layer: the reviewed Last Calls sheet (a CSV export) applied
// to the link records read from WordPress. Pure: no I/O.
//
// Rules (decision of Dec 12, recorded in import/README.md):
// - "Last Call?" = Y: the link belongs to a Last Call. N or blank: an ordinary link.
// - kind_override replaces the proposed kind on any row. Without one, a Y row
//   takes the proposed kind, and an N or blank row takes it only when it is
//   high confidence (else it keeps the kind WordPress gave it, if any).
// - Last Calls are grouped by person: each person has at most one per episode,
//   with every Y link that ends up theirs (decision of Dec 15). Whose link it is:
//   reassign_to when set, otherwise the row's person. last_call_id never decides
//   it, so rows that share one can go to different people.
// - Someone the sheet gives no Last Call of their own in that episode gets a new
//   one, and so does a Y row with no last_call_id (a sponsor row).
// - reassign_to on an N or blank row, or a name that can't be read, is an error.
// - Rows with row_type "last_call (no link)" are never imported. They only say
//   that a person gave a Last Call, and when.
// - A Y row's link check (status, archive copy) comes along, so the site can
//   send a dead link to its archive copy or show it as plain text.
//
// Nothing is guessed: anything unexpected is returned as an error, and the
// import stops before writing.

import { KINDS, type Kind, type LinkRecord } from "./links.ts";

export type Row = Record<string, string>;
type Role = "host" | "guest";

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

/** RFC 4180 CSV: quoted fields may hold commas, newlines and doubled quotes. `columns` must each be there once. */
export function parseCsv(text: string, columns: readonly string[] = COLUMNS): Row[] {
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
	const [first = [], ...body] = rows.filter((r) => r.some((f) => f.trim()));
	// Columns are found by name: their order doesn't matter, and ones the import
	// doesn't use are passed through unread.
	const header = first.map((h) => h.trim());
	const missing = columns.filter((c) => !header.includes(c));
	if (missing.length) throw new Error(`the CSV has no column(s) ${missing.join(", ")}`);
	const twice = columns.filter((c) => header.indexOf(c) !== header.lastIndexOf(c));
	if (twice.length) throw new Error(`the CSV has more than one column named ${twice.join(", ")}`);
	return body.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

/**
 * One person's Last Call in one episode, with at least one link. `key` ends its
 * slug, and is unique in the episode: the N of "#307-LC3" when the sheet gives
 * the person that Last Call, otherwise the name ("tim-wilson"), so it stays the
 * same when other rows change. `isNew`: the sheet has no Last Call of theirs.
 */
export type LastCallRecord = { key: string; giver: string; role: Role; timestamp: string; isNew: boolean };
/** What the sheet says about one link, keyed by episode number and link position. `lastCall` is a LastCallRecord's key. */
export type ReviewedLink = { kind: Kind | null; lastCall: string | null; addedBy: string; status: string; archiveUrl: string };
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
/** How names are matched: without regard to case or accents. */
const fold = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const seconds = (timestamp: string) => timestamp.split(":").reduce((s, n) => s * 60 + Number(n), 0);
const nameKey = (name: string) => fold(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Check every row against the rules and the WordPress links, and turn the
 * sheet into records. `source` holds each numbered episode's links.
 */
export function readReview(rows: Row[], source: Map<number, LinkRecord[]>): { reviewed: Reviewed; errors: string[] } {
	const errors: string[] = [];
	const links: Reviewed["links"] = new Map();
	const stats = { rows: rows.length, yes: 0, no: 0, blank: 0, noLink: 0, overrides: 0, reassigned: 0 };

	// Each person's own Last Call by episode, with or without a link: the sheet
	// numbers them by when they were spoken, so someone with two keeps the first.
	type Own = { number: number; call: LastCallRecord };
	const own = new Map<number, Map<string, Own>>();
	const hosts = new Set<string>();
	for (const r of rows) {
		const person = PERSON.exec(r.person);
		if (person?.[2] === "host") hosts.add(fold(person[1]));
		if (!r.last_call_id) continue;
		const id = LAST_CALL_ID.exec(r.last_call_id);
		if (!id || !person) {
			errors.push(`${r.row_id}: can't read the Last Call "${r.last_call_id}" given by "${r.person}"`);
			continue;
		}
		const [episode, number] = [Number(id[1]), Number(id[2])];
		const people = own.get(episode) ?? new Map<string, Own>();
		own.set(episode, people);
		const before = people.get(fold(person[1]));
		if (before && before.call.role !== person[2]) errors.push(`${r.row_id}: ${person[1]} is a ${person[2]} here and a ${before.call.role} in another row of this episode`);
		else if (!before || number < before.number) people.set(fold(person[1]), { number, call: { key: String(number), giver: person[1], role: person[2] as Role, timestamp: r.timestamp, isNew: false } });
	}

	const seen = new Set<string>();
	const lastCalls: Reviewed["lastCalls"] = new Map();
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

		let lastCall: string | null = null;
		if (yes) {
			const lc = r.last_call_id ? LAST_CALL_ID.exec(r.last_call_id) : null;
			if (lc && Number(lc[1]) !== episode) fail(`last_call_id "${r.last_call_id}" is another episode's`);
			const people = own.get(episode);
			const who = PERSON.exec(r.reassign_to || r.person);
			// A name without "(host)" or "(guest)" will do when they have a Last Call here.
			const name = who?.[1] ?? r.reassign_to;
			let call = people?.get(fold(name))?.call;
			const given = lastCalls.get(episode) ?? [];
			if (call && who && call.role !== who[2]) {
				fail(`"${r.reassign_to || r.person}" is a ${call.role} in this episode`);
				continue;
			}
			if (!call) {
				if (!who) {
					fail(`can't tell whose Last Call this is: ${r.reassign_to ? `reassign_to is "${r.reassign_to}", expected "Name (host)" or "Name (guest)"` : `person is "${r.person}" and reassign_to is blank`}`);
					continue;
				}
				// A misspelled name would make a new person; a host's can be checked.
				if (who[2] === "host" && !hosts.has(fold(name))) {
					fail(`"${name}" isn't a host anywhere else in the sheet (misspelled?)`);
					continue;
				}
				call = given.find((c) => c.isNew && fold(c.giver) === fold(name)) ?? { key: nameKey(name), giver: name, role: who[2] as Role, timestamp: "", isNew: true };
				if (call.role !== who[2]) {
					fail(`"${who[0]}" is a ${call.role} in another row of this episode`);
					continue;
				}
				// When: that of the Last Call they spoke during, the earliest of their
				// rows. A sponsor row's time is the sponsor's, so it isn't used.
				if (r.last_call_id && (!call.timestamp || seconds(r.timestamp) < seconds(call.timestamp))) call.timestamp = r.timestamp;
			}
			if (r.reassign_to) stats.reassigned++;
			if (!given.includes(call)) lastCalls.set(episode, [...given, call]);
			lastCall = call.key;
		}
		links.set(linkKey(episode, position), {
			kind,
			lastCall,
			addedBy: yes ? r.added_by : "",
			status: yes ? r.status : "",
			archiveUrl: yes ? r.archive_url : "",
		});
	}

	// The sheet's own first, then the new ones, whatever order the rows are in.
	for (const list of lastCalls.values()) list.sort((a, b) => Number(a.isNew) - Number(b.isNew) || a.key.localeCompare(b.key, "en", { numeric: true }));
	return { reviewed: { lastCalls, links, stats }, errors };
}
