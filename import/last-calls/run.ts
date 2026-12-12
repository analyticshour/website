// Last Calls and link types: detect, assign, type and check, then write the
// review rows (docs/requirements/last-calls-and-link-types.md, sections 1-5).
// Read-only: reads the staged raw import, fetches the linked pages (cached),
// writes a CSV. Nothing is written to EmDash.
//
//   node import/last-calls/run.ts --episodes 23,46,68 --out ../design-handoff/last-calls-test.csv
//   --episodes all: every episode (bonus and rebroadcasts included)
//   --links-out file.csv: the links that aren't Last Calls, with kind (when high), status and archive copy
//   options: --db import/.work/raw.db  --cache import/.work/link-check.json  --no-fetch
//   --no-retry: keep failed checks from the cache too; fetch only what is missing or older than 7 days
import { DatabaseSync } from "node:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SOURCE_QUERY } from "../lib/compare.ts";
import { isSkip, mapPost } from "../lib/map-episode.ts";
import type { LinkRecord } from "../lib/links.ts";
import { blockText } from "../lib/wp-episode.ts";
import { parenthetical, pageEvidence, propose, siteEvidence, spokenEvidence, structuralEvidence, type Evidence, type Proposal } from "./kinds.ts";
import { LinkChecker, type Check } from "./linkcheck.ts";
import { TranscriptIndex, words, type Mention } from "./match.ts";
import { findSegment, splitLastCalls, type Confidence, type LastCall, type Segment } from "./segment.ts";
import { hms, parseTurns, type Turn } from "./transcript.ts";

const here = dirname(fileURLToPath(import.meta.url));
const { values: args } = parseArgs({
	options: {
		episodes: { type: "string" },
		out: { type: "string" },
		"links-out": { type: "string" },
		db: { type: "string", default: resolve(here, "../.work/raw.db") },
		cache: { type: "string", default: resolve(here, "../.work/link-check.json") },
		"no-fetch": { type: "boolean", default: false },
		"no-retry": { type: "boolean", default: false },
		site: { type: "string", default: "https://analyticshour.io" },
	},
});
if (!args.episodes || !args.out) {
	console.error("usage: node import/last-calls/run.ts --episodes 23,46 --out file.csv [--db …] [--cache …] [--no-fetch]");
	process.exit(2);
}
const wanted = args.episodes === "all" ? null : args.episodes.split(",").map(Number);

/** Sponsor wording inside the Last Calls segment (a mid-segment ad read). */
const SPONSOR = /brought to you by|our sponsor|sponsored by|quick break|word from|our friends (?:at|over at)|free (?:trial|for six months)|\.com ?slash|promo code|discount code/i;
/** Phrases that name a sponsor: "our sponsor, ObservePoint", "the Conductrics Quiz", "brought to you by Stape". */
const SPONSOR_NAMES = [
	/(?:brought to you by|sponsored by|our sponsor,?|our sponsors?,? (?:at|over at)?|thanks to our sponsor,?)\s+(?:the (?:folks|team) (?:at|over at) )?([A-Z][\w.-]+(?:[ -][A-Z][\w.-]+)?)/g,
	/\b(?:the )?([A-Z][\w-]+) (?:quiz|quizzical query)\b/g,
];
const RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const minConf = (...c: (Confidence | null)[]) => c.filter(Boolean).sort((a, b) => RANK[a!] - RANK[b!])[0] ?? null;

type Assign =
	| { as: "last_call"; call: LastCall; mention: Mention | null; addedBy: string | null; confidence: Confidence; why: string }
	| { as: "sponsor" | "announcer" | "show" | "unfound"; mention: Mention | null; why: string };

type Row = Record<string, string>;
const COLUMNS = [
	// Section 5, in order.
	"row_id", "episode", "title", "episode_page", "timestamp", "audio_at_timestamp", "person", "last_call_text",
	"link_label", "url", "status", "archive_url", "proposed_kind", "kind_confidence",
	"accept", "kind_override", "reassign_to", "mark_as_sponsor_or_announcer", "add_last_call", "notes",
	// Extra, to help the reviewer.
	"row_type", "last_call_id", "last_call_confidence", "row_confidence", "added_by", "proposed_label", "final_url",
	"http_code", "page_title", "kind_evidence", "kinds_disagree", "link_position", "detector_notes",
];

const lp = JSON.parse(readFileSync(resolve(here, "../data/legacy-paths.json"), "utf8"));
const db = new DatabaseSync(args.db!, { readOnly: true });
const checker = new LinkChecker(args.cache!, 7, !args["no-retry"]);
const rows: Row[] = [];
const summary: string[] = [];
const other: { kind: string; confidence: Confidence; status: string; row: Row }[] = [];
const eps: { ep: string; title: string; year: string; kind: string; found: boolean; why: string; links: number }[] = [];
const truth: { label: string; truth: string; got: string; conf: Confidence }[] = [];

const episodes = (db.prepare(SOURCE_QUERY).all() as never[])
	.map((r) => mapPost(r, lp, Date.now()))
	.filter((m) => !isSkip(m) && (!wanted || (m.info.kind === "numbered" && wanted.includes(m.data.episode_number!))))
	// By number; bonus episodes and rebroadcasts (no number) last, by date.
	.sort((a, b) => (a.data.episode_number ?? 1e6) - (b.data.episode_number ?? 1e6) || String(a.publishedAt).localeCompare(String(b.publishedAt)));
const transcripts = new Map<string, string>();

// Check every link first (fetching is the slow part; it runs 4 at a time).
const checks = new Map<string, Check>();
if (!args["no-fetch"]) {
	// Each URL with the date of the (first) episode that links it.
	const when = new Map<string, { date: string; label: string }>();
	for (const m of episodes)
		for (const l of m.info.links as LinkRecord[])
			if (l.url && !when.has(l.url)) when.set(l.url, { date: (m as { publishedAt?: string | null }).publishedAt?.slice(0, 10) ?? "", label: l.label });
	const urls = [...when.keys()];
	let done = 0;
	process.on("SIGINT", () => {
		checker.save();
		console.error(`stopped at ${done} of ${urls.length}; run the same command to go on`);
		process.exit(130);
	});
	try {
	await Promise.all(
		urls.map(async (u) => {
			checks.set(u, await checker.check(u, when.get(u)!.date || undefined, when.get(u)!.label));
			if (++done % 100 === 0) console.error(`link check: ${done} of ${urls.length}`);
		}),
	);
	} finally {
		checker.save();
	}
}

for (const m of episodes) {
	const num = m.data.episode_number;
	const ep = num ? `#${String(num).padStart(3, "0")}` : `(${m.info.kind})`;
	const lastCallId = (c: LastCall) => `${num ? `#${num}` : ep}-${c.id}`;
	const linkRowId = (l: LinkRecord) => `${ep}-L${l.position}`;
	const year = String(m.publishedAt ?? "").slice(0, 4) || "scheduled";
	const title = m.data.title as string;
	const page = m.data.legacy_path ? args.site + m.data.legacy_path : "";
	const audio = (m.data.audio_url as string) ?? "";
	const notesText = ((m.data.show_notes ?? []) as never[]).map(blockText).join("\n");
	const lines = (m.data.transcript ?? []).map(blockText) as string[];
	// Another episode's transcript pasted here by mistake (#90 has #89's) says nothing about this one.
	const sameAs = lines.length ? transcripts.get(lines.join("\n")) : undefined;
	if (lines.length && !sameAs) transcripts.set(lines.join("\n"), ep);
	const { turns } = parseTurns(sameAs ? [] : lines, title, notesText);
	const seg = findSegment(turns);
	const calls = seg ? splitLastCalls(turns, seg) : [];
	// Speakers' names aren't evidence of a mention; their own bio links are handled apart.
	const speakerWords = new Set(turns.filter((t) => t.role === "host" || t.role === "guest").flatMap((t) => words(t.speaker)));
	const index = new TranscriptIndex(turns, speakerWords);
	const sponsors = sponsorNames([notesText, ...turns.filter((t) => t.role !== "guest").map((t) => t.text)].join("\n"));
	const links = m.info.links as LinkRecord[];
	const itemCount = new Map<string, number>();
	for (const l of links) itemCount.set(l.item, (itemCount.get(l.item) ?? 0) + 1);

	const assigned = new Map<number, Assign>();
	for (const l of links) assigned.set(l.position, assign(l, turns, seg, calls, index, sponsors, speakerWords));
	// Links nowhere in the transcript: list order is a hint, never the answer.
	// Only for links listed after everything spoken earlier in the show.
	if (seg) {
		const lcPos = links.filter((l) => assigned.get(l.position)!.as === "last_call").map((l) => l.position);
		const showPos = links.filter((l) => assigned.get(l.position)!.as === "show").map((l) => l.position);
		for (const l of links) {
			const a = assigned.get(l.position)!;
			if (a.as !== "unfound" || !lcPos.length || l.position < Math.min(...lcPos) || l.position < Math.max(0, ...showPos)) continue;
			const prev = Math.max(...lcPos.filter((p) => p < l.position));
			const near = assigned.get(prev) as Extract<Assign, { as: "last_call" }>;
			assigned.set(l.position, { as: "last_call", call: near.call, mention: null, addedBy: null, confidence: "low", why: `not found in the transcript; listed after link ${prev}, ${near.call.giver}'s Last Call` });
		}
	}

	// Kinds.
	const kinds = new Map<number, { p: Proposal; paren: ReturnType<typeof parenthetical>; check: Check | undefined; noParen: Proposal }>();
	let n = 0;
	const firstOfItem = new Set<string>();
	for (const l of links) {
		const multi = (itemCount.get(l.item) ?? 1) > 1;
		const first = !firstOfItem.has(l.item);
		firstOfItem.add(l.item);
		const paren = !multi || first ? parenthetical(l.item) : null;
		const check = checks.get(l.url);
		const a = assigned.get(l.position)!;
		const ev: Evidence[] = [];
		const mention = a.mention ?? index.mentions(l.label, l.url)[0] ?? null;
		if (mention) ev.push(...spokenEvidence(turns[mention.turn].text, mention.words));
		// A hijacker's page says nothing about the link that was cited.
		const hijacked = check?.status === "hijacked";
		const seen = (hijacked ? null : check?.page) ?? check?.archivePage ?? null;
		ev.push(...pageEvidence(seen));
		ev.push(...structuralEvidence(l.url, l.label, seen, a.as === "last_call"));
		ev.push(...siteEvidence((hijacked ? null : check?.finalUrl) ?? l.url));
		if (!hijacked && check?.finalUrl && check.finalUrl !== l.url) for (const e of siteEvidence(l.url)) if (!ev.some((x) => x.what === e.what)) ev.push(e);
		const p = propose(paren, ev);
		const noParen = propose(null, ev);
		if (paren?.kind) truth.push({ label: l.label, truth: paren.kind, got: noParen.kind, conf: noParen.confidence });
		kinds.set(l.position, { p, paren, check, noParen });
		n++;
	}

	// Rows.
	const base = (ts: string | null, t: number | null): Row => ({
		episode: ep,
		title,
		episode_page: page,
		timestamp: t !== null ? hms(t) : (ts ?? ""),
		audio_at_timestamp: audio && t !== null ? `${audio}#t=${Math.floor(t)}` : "",
	});
	const linkCols = (l: LinkRecord): Row => {
		const k = kinds.get(l.position)!;
		const c = k.check;
		const notes: string[] = [];
		if (c?.page?.title && l.label && c.status !== "hijacked") {
			const lw = new Set(words(l.label));
			const tw = words(c.page.title);
			if (lw.size >= 2 && !tw.some((w) => lw.has(w)) && !/just a moment|access denied|attention required|amazon\.com$|^amazon|sign in|log in|403|404|not found|error/i.test(c.page.title))
				notes.push(`page title doesn't match the label: "${c.page.title.slice(0, 90)}"`);
		}
		if (c?.status === "hijacked") notes.push(`the site now serves something else: "${(c.page?.title ?? "").slice(0, 60)}"${c.archiveUrl ? "" : "; no safe archive copy"}`);
		if (c?.status === "hijacked" && c.archiveUrl && !c.archivePage) notes.push("archive copy chosen by date, not read: open it to check");
		if (c?.status === "blocked") notes.push(`site refused the check${c.code ? ` (HTTP ${c.code})` : ""}: status unknown`);
		if (c?.status === "redirected" && c.finalUrl && new URL(c.finalUrl).pathname === "/" && new URL(l.url).pathname.length > 1) notes.push("redirects to a home page: the page may be gone");
		if (c?.status === "error") notes.push(`check failed: ${c.error}`);
		if (k.paren && !k.paren.kind) notes.push(`parenthetical "${k.paren.raw}" names no kind`);
		return {
			row_id: linkRowId(l),
			link_label: l.label,
			url: l.url,
			status: c ? c.status : l.url ? "not checked" : "no-url",
			archive_url: c?.archiveUrl ?? "",
			proposed_kind: k.p.kind,
			kind_confidence: k.p.confidence,
			proposed_label: k.paren && k.paren.label !== l.label ? k.paren.label : "",
			final_url: c?.finalUrl && c.finalUrl !== l.url ? c.finalUrl : "",
			http_code: c?.code ? String(c.code) : "",
			page_title: (c?.page?.title ?? c?.archivePage?.title ?? "").slice(0, 160),
			kind_evidence: k.p.evidence.map((e) => `${e.kind} ← ${e.from}: ${e.what}`).join("; "),
			kinds_disagree: k.p.disagree ? "yes" : "",
			link_position: String(l.position),
			detector_notes: notes.join("; "),
		};
	};

	for (const c of calls) {
		const t = turns[c.first];
		const own = links.filter((l) => {
			const a = assigned.get(l.position)!;
			return a.as === "last_call" && a.call === c;
		});
		const lcBase = {
			...base(t.ts, t.t),
			person: `${c.giver} (${c.role})`,
			last_call_text: c.text.slice(0, 700) + (c.text.length > 700 ? " …" : ""),
			last_call_id: lastCallId(c),
		};
		if (!own.length) {
			rows.push({ ...lcBase, row_id: `${lastCallId(c)}-nolink`, row_type: "last_call (no link)", last_call_confidence: c.confidence, row_confidence: c.confidence, detector_notes: ["no link was matched to this Last Call", ...c.notes].join("; "), accept: "" });
			continue;
		}
		for (const l of own) {
			const a = assigned.get(l.position) as Extract<Assign, { as: "last_call" }>;
			const lc = minConf(c.confidence, a.confidence)!;
			const lk = linkCols(l);
			const kc = kinds.get(l.position)!.p;
			const rc = minConf(lc, kc.confidence)!;
			rows.push({
				...lcBase,
				...lk,
				row_type: a.addedBy ? "last_call (yes, and)" : "last_call",
				last_call_confidence: lc,
				row_confidence: rc,
				added_by: a.addedBy ?? "",
				// Both confidences high, and the page still looks like the one cited.
				accept: rc === "high" && !/page title doesn't match|the page may be gone|names no kind/.test(lk.detector_notes) ? "Y" : "",
				detector_notes: [a.why, ...c.notes, lk.detector_notes].filter(Boolean).join("; "),
			});
		}
	}
	// Links that aren't Last Calls never go to review for their kind: a high
	// one is used, anything else leaves kind empty (no pill). Only a link
	// spoken inside the segment that was read as a sponsor's is listed, so a
	// reviewer can confirm it isn't a Last Call.
	for (const l of links) {
		const a = assigned.get(l.position)!;
		if (a.as === "last_call") continue;
		const k = kinds.get(l.position)!.p;
		const inSeg = !!(seg && a.mention && a.mention.turn >= seg.start && a.mention.turn < seg.end);
		const ck = checks.get(l.url);
		other.push({
			kind: k.confidence === "high" ? k.kind : "",
			confidence: k.confidence,
			status: ck?.status ?? "",
			row: { row_id: linkRowId(l), episode: ep, title, link_position: String(l.position), link_label: l.label, url: l.url, kind: k.confidence === "high" ? k.kind : "", status: ck?.status ?? "", archive_url: ck?.archiveUrl ?? "", assigned_as: a.as, page_title: (ck?.page?.title ?? "").slice(0, 160) },
		});
		if (!inSeg) continue;
		const t = a.mention ? turns[a.mention.turn] : null;
		const lk = linkCols(l);
		rows.push({
			...base(t?.ts ?? null, t?.t ?? null),
			person: a.as === "sponsor" ? "(sponsor)" : a.as === "announcer" ? "(announcer)" : "",
			last_call_text: t ? excerpt(t, a.mention!) : "",
			...lk,
			row_type: `link (${a.as === "show" ? "mentioned in the show" : a.as === "unfound" ? "not found in the transcript" : a.as})`,
			row_confidence: k.confidence,
			accept: "",
			detector_notes: [a.why, lk.detector_notes].filter(Boolean).join("; "),
		});
	}

	eps.push({
		ep, title, year, kind: m.info.kind, found: !!seg, links: links.length,
		why: seg ? "" : sameAs ? `has ${sameAs}'s transcript` : !lines.length ? "no transcript" : turns.length < 10 ? "transcript has no speaker labels" : "no Last Calls in the transcript",
	});
	const count = (as: string) => links.filter((l) => assigned.get(l.position)!.as === as).length;
	const yesAnd = links.filter((l) => (assigned.get(l.position) as { addedBy?: string }).addedBy).length;
	summary.push(
		[
			ep,
			seg ? `${hms(turns[seg.start].t!)} ${turns[seg.start].speaker} (${seg.confidence})` : "none",
			`${calls.length} (${calls.map((c) => c.giver.split(" ")[0]).join(", ")})`,
			links.length,
			count("last_call"),
			yesAnd,
			count("sponsor"),
			count("announcer"),
			count("show"),
			count("unfound"),
		].join(" | "),
	);
}

function sponsorNames(text: string): Set<string> {
	const out = new Set<string>();
	for (const re of SPONSOR_NAMES)
		for (const m of text.matchAll(re)) {
			const ws = words(m[1]);
			if (ws.length) out.add(ws.join(""));
			for (const w of ws) if (w.length >= 5) out.add(w);
		}
	return out;
}

function assign(l: LinkRecord, turns: Turn[], seg: Segment | null, calls: LastCall[], index: TranscriptIndex, sponsors: Set<string>, speakerWords: Set<string>): Assign {
	if (!l.url && !l.label) return { as: "unfound", mention: null, why: "empty item" };
	// A link to one of the speakers (the guest's LinkedIn, a host's site) is a bio link.
	const lw = words(l.label);
	const named = lw.filter((w) => !/^(youtube|linkedin|twitter|blog|channel|medium|substack|github|homepage)$/.test(w));
	if (named.length && named.length <= 3 && named.every((w) => speakerWords.has(w)))
		return { as: "show", mention: null, why: `links to a speaker (${l.label})` };
	const ms = index.mentions(l.label, l.url);
	const host = (() => {
		try {
			return new URL(l.url).hostname.replace(/^www\./, "").split(".").at(-2) ?? "";
		} catch {
			return "";
		}
	})();
	const sponsor = (host.length >= 4 && sponsors.has(host)) || lw.some((w) => w.length >= 5 && sponsors.has(w)) ? (sponsors.has(host) ? host : lw.find((w) => sponsors.has(w))) : null;
	if (sponsor) return { as: "sponsor", mention: ms[0] ?? null, why: `${sponsor} is named as a sponsor ("our sponsor", "brought to you by", "… quiz")` };
	const inSeg = seg ? ms.filter((x) => x.turn >= seg.start && x.turn < seg.end) : [];
	const before = seg ? ms.filter((x) => x.turn < seg.start) : ms;
	// A weak mention in the segment and a strong one earlier: talked about in the show, mentioned again in passing.
	if (inSeg.length && before.length && inSeg[0].score < 0.5 && before[0].score >= inSeg[0].score + 0.15)
		return { as: "show", mention: before[0], why: `spoken at ${turns[before[0].turn].ts} (score ${before[0].score}); only a weak mention in the Last Calls (score ${inSeg[0].score})` };
	if (inSeg.length) {
		const best = inSeg[0];
		const tu = turns[best.turn];
		if (SPONSOR.test(tu.text) && tu.role !== "guest" && !calls.some((c) => c.giver === tu.speaker && best.turn >= c.first && best.turn < c.until))
			return { as: "sponsor", mention: best, why: `sponsor wording at ${tu.ts}` };
		const call = calls.find((c) => best.turn >= c.first && best.turn < c.until);
		if (!call) {
			// Said in the opening turn or between Last Calls: nearest following Last Call, low.
			const next = calls.find((c) => c.first > best.turn) ?? calls.at(-1);
			if (!next) return { as: "show", mention: best, why: "spoken in the segment, but no Last Call was found" };
			return { as: "last_call", call: next, mention: best, addedBy: null, confidence: "low", why: `spoken at ${tu.ts} by ${tu.speaker}, before any Last Call started (score ${best.score})` };
		}
		const byGiver = inSeg.find((x) => turns[x.turn].speaker === call.giver && x.turn >= call.first && x.turn < call.until);
		if (tu.speaker === call.giver || byGiver) {
			const m = byGiver ?? best;
			return { as: "last_call", call, mention: m, addedBy: null, confidence: m.score >= 0.6 ? "high" : "medium", why: `spoken at ${turns[m.turn].ts} by ${call.giver} (score ${m.score}: ${m.words.join(", ")})` };
		}
		if (best.score >= 0.5)
			return { as: "last_call", call, mention: best, addedBy: tu.speaker, confidence: "medium", why: `"yes, and": spoken at ${tu.ts} by ${tu.speaker} during ${call.giver}'s Last Call (score ${best.score}: ${best.words.join(", ")})` };
		return { as: "last_call", call, mention: best, addedBy: null, confidence: "low", why: `weak mention at ${tu.ts} by ${tu.speaker} during ${call.giver}'s Last Call (score ${best.score}: ${best.words.join(", ")})` };
	}
	const after = seg ? ms.filter((x) => x.turn >= seg.end) : [];
	if (before.length) {
		const tu = turns[before[0].turn];
		return { as: "show", mention: before[0], why: `spoken at ${tu.ts} by ${tu.speaker} (score ${before[0].score}), before Last Calls` };
	}
	if (after.length) {
		const tu = turns[after[0].turn];
		return { as: "announcer", mention: after[0], why: `spoken only after the Last Calls (${tu.ts}, ${tu.speaker})` };
	}
	return { as: "unfound", mention: null, why: "not found in the transcript" };
}

function excerpt(t: Turn, m: Mention): string {
	const low = t.text.toLowerCase();
	const at = Math.max(0, low.indexOf(m.words[0].split("~").at(-1)!));
	const from = Math.max(0, at - 200);
	return `${t.speaker}: ${from ? "… " : ""}${t.text.slice(from, at + 300)}${at + 300 < t.text.length ? " …" : ""}`;
}

// CSV.
// row_id is how a reviewed sheet finds its way back to the row: never write one that repeats.
for (const [file, ids] of [["--out", rows.map((r) => r.row_id)], ["--links-out", other.map((o) => o.row.row_id)]] as const) {
	const seen = new Set<string>();
	const bad = new Set(ids.filter((id) => !id || seen.size === seen.add(id).size));
	if (bad.size) {
		console.error(`error: ${bad.size} missing or repeated row_id in ${file}: ${[...bad].slice(0, 10).join(", ")}. No CSV written.`);
		process.exit(1);
	}
}
const esc = (v: string) => `"${(v ?? "").replace(/"/g, '""')}"`;
writeFileSync(args.out!, [COLUMNS.map(esc).join(","), ...rows.map((r) => COLUMNS.map((c) => esc(r[c] ?? "")).join(","))].join("\r\n") + "\r\n");
if (args["links-out"]) {
	const cols = ["row_id", "episode", "title", "link_position", "link_label", "url", "kind", "status", "archive_url", "assigned_as", "page_title"];
	writeFileSync(args["links-out"], [cols.map(esc).join(","), ...other.map((o) => cols.map((c) => esc(o.row[c] ?? "")).join(","))].join("\r\n") + "\r\n");
}

// Console summary.
const tally = (key: string) => {
	const t: Record<string, number> = {};
	for (const r of rows) t[r[key] || "-"] = (t[r[key] || "-"] ?? 0) + 1;
	return JSON.stringify(t);
};
console.log("episode | segment start | Last Calls | links | as Last Calls | of which yes-and | sponsor | announcer | in the show only | not found");
for (const s of summary) console.log(s);
console.log(`\nrows: ${rows.length}; by type ${tally("row_type")}`);
console.log(`row confidence: ${tally("row_confidence")}`);
const review = rows.filter((r) => r.accept !== "Y").length;
console.log(`rows to review: ${review}; pre-accepted (both confidences high): ${rows.length - review}`);
const oc: Record<string, number> = {};
for (const o of other) oc[o.kind || `(empty: ${o.confidence})`] = (oc[o.kind || `(empty: ${o.confidence})`] ?? 0) + 1;
console.log(`other links (not in the sheet): ${other.length}; kinds ${JSON.stringify(oc)}`);
console.log(`kind confidence: ${tally("kind_confidence")}; Last Call confidence: ${tally("last_call_confidence")}`);
const st: Record<string, number> = {};
for (const c of checks.values()) st[c.status] = (st[c.status] ?? 0) + 1;
console.log(`link check (${checks.size} URLs): ${JSON.stringify(st)}`);
console.log(`fetched in this run: ${checker.fetched.length}; from the cache: ${checks.size - checker.fetched.length} (own pages included)`);
const right = truth.filter((x) => x.got === x.truth);
console.log(`kind vs parentheticals (classifier run without them): ${right.length} of ${truth.length} agree`);
for (const x of truth.filter((x) => x.got !== x.truth)) console.log(`  ${x.truth} → proposed ${x.got} (${x.conf}): ${x.label.slice(0, 80)}`);
console.log(`wrote ${args.out}`);

// By year, and the episodes with no segment.
const yearOf = new Map(eps.map((e) => [e.ep, e.year]));
const years = [...new Set(eps.map((e) => e.year))].sort();
console.log("\nyear | episodes | with Last Calls | no segment | no usable transcript | rows | to review | high | medium | low");
for (const y of years) {
	const es = eps.filter((e) => e.year === y);
	const rs = rows.filter((r) => yearOf.get(r.episode) === y);
	const conf = (c: string) => rs.filter((r) => r.row_confidence === c).length;
	const none = es.filter((e) => !e.found);
	const spoken = none.filter((e) => e.why.startsWith("no Last Calls")).length;
	console.log([y, es.length, es.length - none.length, spoken, none.length - spoken, rs.length, rs.filter((r) => r.accept !== "Y").length, conf("high"), conf("medium"), conf("low")].join(" | "));
}
console.log("\nno Last Calls segment:");
for (const e of eps.filter((x) => !x.found)) console.log(`  ${e.year} ${e.ep} ${e.title} — ${e.why}`);
