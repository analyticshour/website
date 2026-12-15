// The AI pass over the Last Calls sheet: propose "Last Call?" and reassign_to
// for the rows Tim hasn't filled, so he reviews only the uncertain ones.
// Local files only: nothing is fetched and nothing is written to EmDash or to
// the sheet. The model's part is ai-pass-prompt.md, one answer file per episode.
//
//   node import/last-calls/ai-pass.ts prep  --work <dir>
//   node import/last-calls/ai-pass.ts score --work <dir>
//   node import/last-calls/ai-pass.ts write --work <dir> --fill high:Y:given --out ../design-handoff/last-calls-ai-pass.csv \
//        --disagree-out ../design-handoff/last-calls-ai-pass-prefilled.csv
//   options: --sheet ../design-handoff/last-calls-reviewed.csv  --detector ../design-handoff/last-calls-full.csv
//            --db import/.work/raw.db  --reviewed-from 290
//
// prep   writes <dir>/episodes/<n>.md (what the model reads) and <dir>/full/<n>.txt (the whole transcript).
//        They never hold Tim's values or the detector's confidence.
// score  compares <dir>/answers/<n>.json and <dir>/how/<n>.json with Tim's values, for the episodes he has reviewed.
// write  writes the CSV for the blank rows of the other episodes, and checks that the sheet with the
//        filled rows still imports (lib/reviewed-links.ts). --disagree-out lists the rows that already
//        have a value the pass disagrees with; they are never changed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { SOURCE_QUERY } from "../lib/compare.ts";
import type { LinkRecord } from "../lib/links.ts";
import { isSkip, mapPost } from "../lib/map-episode.ts";
import { parseCsv, readReview, type Row } from "../lib/reviewed-links.ts";
import { blockText } from "../lib/wp-episode.ts";
import { TranscriptIndex, words, type Mention } from "./match.ts";
import { findSegment, type Segment } from "./segment.ts";
import { parseTurns, type Turn } from "./transcript.ts";

const here = dirname(fileURLToPath(import.meta.url));
const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		work: { type: "string" },
		sheet: { type: "string", default: resolve(here, "../../../design-handoff/last-calls-reviewed.csv") },
		/** The detector's own output: which rows it pre-accepted, so came with a Y already filled in. */
		detector: { type: "string", default: resolve(here, "../../../design-handoff/last-calls-full.csv") },
		db: { type: "string", default: resolve(here, "../.work/raw.db") },
		/** Tim has reviewed every episode from this one up. */
		"reviewed-from": { type: "string", default: "290" },
		/** Which answers are filled without review: confidence:N, or confidence:Y:how the link comes up. */
		fill: { type: "string" },
		out: { type: "string" },
		"disagree-out": { type: "string" },
	},
});
const command = positionals[0];
if (!["prep", "score", "write"].includes(command) || !args.work || (command === "write" && (!args.out || !args.fill))) {
	console.error("usage: node import/last-calls/ai-pass.ts prep|score|write --work <dir> [--fill high:Y:given --out file.csv]");
	process.exit(2);
}
const fillBands = new Set(args.fill?.split(",") ?? []);
for (const b of fillBands)
	if (!/^(?:high|medium|low):(?:N|Y:(?:given|aside|other))$/.test(b)) {
		console.error(`--fill "${b}" is not a band: use confidence:N or confidence:Y:given|aside|other, e.g. high:Y:given`);
		process.exit(2);
	}
const work = resolve(args.work);
const reviewedFrom = Number(args["reviewed-from"]);

const NO_LINK = "last_call (no link)";
const ANSWER = "Last Call?";
const epOf = (r: Row) => Number(r.episode.replace("#", ""));
const answerOf = (r: Row) => r[ANSWER].toUpperCase();
const giverOf = (r: Row) => r.reassign_to || r.person;

type Episode = { number: number; title: string; turns: Turn[]; seg: Segment | null; links: LinkRecord[]; index: TranscriptIndex };
type Answer = { row_id: string; last_call: "Y" | "N"; person: string; confidence: "high" | "medium" | "low"; note: string; how: How };
/** Given as (part of) the Last Call, the giver's own aside, or brought up by someone else. Empty on N. */
type How = "given" | "aside" | "other" | "";
const HOWS = ["given", "aside", "other"];
const bandOf = (a: Answer) => `${a.confidence}:${a.last_call}${a.last_call === "Y" ? `:${a.how}` : ""}`;

const sheet = parseCsv(readFileSync(args.sheet!, "utf8"));
const rowsByEpisode = Map.groupBy(
	sheet.filter((r) => r.row_type !== NO_LINK),
	epOf,
);

// The same transcripts, read the same way, as the detector (run.ts).
const lp = JSON.parse(readFileSync(resolve(here, "../data/legacy-paths.json"), "utf8"));
const db = new DatabaseSync(args.db!, { readOnly: true });
const episodes = new Map<number, Episode>();
const source = new Map<number, LinkRecord[]>();
for (const raw of db.prepare(SOURCE_QUERY).all() as never[]) {
	const m = mapPost(raw, lp, Date.now());
	if (isSkip(m) || m.info.kind !== "numbered" || !m.data.episode_number) continue;
	const number = m.data.episode_number as number;
	const links = m.info.links as LinkRecord[];
	source.set(number, links);
	if (!rowsByEpisode.has(number)) continue;
	const notes = ((m.data.show_notes ?? []) as never[]).map(blockText).join("\n");
	const { turns } = parseTurns((m.data.transcript ?? []).map(blockText) as string[], m.data.title as string, notes);
	const speakers = new Set(turns.filter((t) => t.role === "host" || t.role === "guest").flatMap((t) => words(t.speaker)));
	episodes.set(number, { number, title: m.data.title as string, turns, seg: findSegment(turns), links, index: new TranscriptIndex(turns, speakers) });
}
db.close();
for (const n of rowsByEpisode.keys()) if (!episodes.get(n)?.seg) throw new Error(`#${n} is in the sheet but has no Last Calls segment in this source: is it the one the detector read?`);

/** Rule 1: spoken before the announcement and never after it. */
function onlyBefore(e: Episode, r: Row): Mention | null {
	const ms = e.index.mentions(r.link_label, r.url);
	return ms.some((m) => m.turn >= e.seg!.start) ? null : (ms[0] ?? null);
}

/** Everyone the sheet knows gave a Last Call in the episode: the only people reassign_to can name. */
function givers(n: number): Set<string> {
	return new Set(sheet.filter((r) => epOf(r) === n && r.last_call_id).map((r) => r.person));
}

if (command === "prep") prep();
else if (command === "score") score();
else write();

function prep() {
	for (const d of ["episodes", "full", "answers", "how"]) mkdirSync(join(work, d), { recursive: true });
	for (const e of episodes.values()) {
		const line = (t: Turn) => `[${t.ts ?? "?"}] ${t.speaker}: ${t.text}`;
		const at = (m: Mention | undefined) => (m ? `[${e.turns[m.turn].ts}] ${e.turns[m.turn].speaker} (words: ${m.words.join(", ")})` : "none found");
		const rows = rowsByEpisode.get(e.number)!;
		const people = new Set([...givers(e.number), ...e.turns.filter((t) => t.role === "host" || t.role === "guest").map((t) => `${t.speaker} (${t.role})`)]);
		const judged = rows.map((r) => {
			const ms = e.index.mentions(r.link_label, r.url);
			return [
				`- row_id: ${r.row_id}`,
				`  label: ${r.link_label}`,
				`  url: ${r.url || "(none)"}`,
				`  page title: ${r.page_title || "(unknown)"}`,
				`  detected person (may be wrong): ${/\((?:host|guest)\)$/.test(r.person) ? r.person : "none"}`,
				`  word match before the announcement: ${at(ms.find((m) => m.turn < e.seg!.start))}`,
				`  word match after the announcement: ${at(ms.find((m) => m.turn >= e.seg!.start))}`,
			].join("\n");
		});
		const from = Math.max(0, e.seg!.start - 4);
		const text = [
			`# Episode ${e.number}: ${e.title}`,
			`\n## People (use these names exactly)\n${[...people].map((p) => `- ${p}`).join("\n")}`,
			`\n## The episode's whole links list, in show-notes order\n${e.links.map((l) => `${l.position}. ${l.label} <${l.url}>`).join("\n")}`,
			`\n## Rows to judge (${rows.length})\n${judged.join("\n")}`,
			`\n## Transcript, from just before the Last Call announcement to the end`,
			...e.turns.slice(from).map((t) => (t.i === e.seg!.start ? "\n=== LAST CALL ANNOUNCEMENT (detected) ===\n" : "") + line(t)),
		];
		writeFileSync(join(work, "episodes", `${e.number}.md`), text.join("\n") + "\n");
		writeFileSync(join(work, "full", `${e.number}.txt`), e.turns.map(line).join("\n") + "\n");
	}
	const nums = [...episodes.keys()].sort((a, b) => a - b);
	console.log(`prepared ${nums.length} episodes in ${work}`);
	console.log(`calibration (#${reviewedFrom} and up): ${nums.filter((n) => n >= reviewedFrom).join(" ")}`);
	console.log(`the rest: ${nums.filter((n) => n < reviewedFrom).join(" ")}`);
}

/** The model's answers for the given episodes, checked: every row answered once, every value allowed. */
function readAnswers(nums: number[]): Map<string, Answer> {
	const out = new Map<string, Answer>();
	const errors: string[] = [];
	for (const n of nums) {
		const file = join(work, "answers", `${n}.json`);
		if (!existsSync(file)) {
			errors.push(`#${n}: no answer file`);
			continue;
		}
		let list: Answer[];
		try {
			list = JSON.parse(readFileSync(file, "utf8"));
		} catch (err) {
			errors.push(`#${n}: ${(err as Error).message}`);
			continue;
		}
		const want = new Set(rowsByEpisode.get(n)!.map((r) => r.row_id));
		for (const a of list) {
			if (!want.delete(a.row_id)) errors.push(`#${n}: unexpected or repeated row ${a.row_id}`);
			if (!["Y", "N"].includes(a.last_call)) errors.push(`${a.row_id}: last_call is "${a.last_call}"`);
			if (!["high", "medium", "low"].includes(a.confidence)) errors.push(`${a.row_id}: confidence is "${a.confidence}"`);
			if (a.last_call === "Y" && !/^.+ \((?:host|guest)\)$/.test(a.person)) errors.push(`${a.row_id}: person is "${a.person}"`);
			out.set(a.row_id, { ...a, how: "", note: String(a.note ?? "").replace(/\s+/g, " ").trim().replace(/\.$/, "") });
		}
		for (const id of want) errors.push(`${id}: no answer`);
		// The second question, on the Y rows.
		const yes = new Set(list.filter((a) => a.last_call === "Y").map((a) => a.row_id));
		let hows: { row_id: string; how: How }[] = [];
		try {
			hows = JSON.parse(readFileSync(join(work, "how", `${n}.json`), "utf8"));
		} catch (err) {
			errors.push(`#${n}: how: ${(err as Error).message}`);
			continue;
		}
		for (const h of hows) {
			if (!yes.delete(h.row_id)) errors.push(`#${n}: how: unexpected or repeated row ${h.row_id}`);
			else if (!HOWS.includes(h.how)) errors.push(`${h.row_id}: how is "${h.how}"`);
			else out.get(h.row_id)!.how = h.how;
		}
		for (const id of yes) errors.push(`${id}: no answer to how`);
	}
	if (errors.length) {
		console.error(errors.join("\n"));
		console.error(`${errors.length} problems in the answers. Stopped.`);
		process.exit(1);
	}
	return out;
}

function proposal(r: Row, answers: Map<string, Answer>): Answer & { rule1: boolean } {
	const m = onlyBefore(episodes.get(epOf(r))!, r);
	const a = answers.get(r.row_id)!;
	if (!m) return { ...a, rule1: false };
	const t = episodes.get(epOf(r))!.turns[m.turn];
	return { row_id: r.row_id, last_call: "N", person: "", confidence: "high", note: `Only mentioned before the Last Call announcement (${t.ts}, ${t.speaker})`, how: "", rule1: true };
}

function score() {
	const rows = [...rowsByEpisode.values()].flat().filter((r) => epOf(r) >= reviewedFrom);
	const answers = readAnswers([...new Set(rows.map(epOf))]);
	const known = rows.filter((r) => answerOf(r));
	console.log(`${known.length} rows with Tim's value; ${rows.length - known.length} left blank by Tim, not scored: ${rows.filter((r) => !answerOf(r)).map((r) => r.row_id).join(", ") || "none"}`);
	// The detector pre-accepted some rows: they came with a Y filled in, and are the easy ones. The rows
	// still blank are the others, so the bands are chosen on the others.
	const preAccepted = new Set(parseCsv(readFileSync(args.detector!, "utf8").replace('"accept"', `"${ANSWER}"`)).filter((r) => r[ANSWER] === "Y").map((r) => r.row_id));
	type Judged = { r: Row; band: string; said: string; yn: boolean; person: boolean | null };
	const judged = (f: (r: Row) => { band: string; said: "Y" | "N"; person: string }): Judged[] =>
		known.map((r) => {
			const p = f(r);
			const yn = p.said === answerOf(r);
			return { r, band: p.band, said: p.said, yn, person: yn && p.said === "Y" ? p.person === giverOf(r) : null };
		});
	const table = (name: string, all: Judged[]) => {
		for (const [which, list] of [
			["rows the detector didn't pre-accept, like the ones to fill", all.filter((j) => !preAccepted.has(j.r.row_id))],
			["rows it pre-accepted", all.filter((j) => preAccepted.has(j.r.row_id))],
			["all rows", all],
		] as const) {
			console.log(`\n${name}: ${which}\nband | rows | Y/N agrees | person agrees (both Y) | row fully right`);
			// Each band, then its parts: "high", "high:Y", "high:Y:given".
			const bands = new Set(list.flatMap((j) => j.band.split(":").map((_, i, parts) => parts.slice(0, i + 1).join(":"))));
			const order = (b: string) => ["high", "medium", "low"].indexOf(b.split(":")[0]);
			for (const band of [...[...bands].sort((a, b) => order(a) - order(b) || a.localeCompare(b)), "all"]) {
				const s = list.filter((j) => band === "all" || `${j.band}:`.startsWith(`${band}:`));
				const pc = (k: number, n: number) => (n ? `${k}/${n} ${((100 * k) / n).toFixed(1)}%` : "-");
				const ps = s.filter((j) => j.person !== null);
				console.log([band, s.length, pc(s.filter((j) => j.yn).length, s.length), pc(ps.filter((j) => j.person).length, ps.length), pc(s.filter((j) => j.yn && j.person !== false).length, s.length)].join(" | "));
			}
		}
	};
	const ai = judged((r) => {
		const p = proposal(r, answers);
		return { band: bandOf(p), said: p.last_call, person: p.person };
	});
	table("AI pass", ai);
	// The detector lists a row as a Last Call, or as a sponsor's link (not a Last Call, with no confidence).
	table(
		"Original detector",
		judged((r) => ({ band: r.last_call_confidence || "sponsor", said: r.last_call_confidence ? "Y" : "N", person: r.person })),
	);
	console.log(`\nrule 1 decided ${known.filter((r) => proposal(r, answers).rule1).length} rows`);
	console.log("\nmisses:");
	for (const j of ai.filter((x) => !x.yn || x.person === false)) {
		const p = proposal(j.r, answers);
		console.log(`  ${j.r.row_id} ${bandOf(p)} "${j.r.link_label.slice(0, 60)}": said ${p.last_call} ${p.person}; Tim ${answerOf(j.r)} ${answerOf(j.r) === "Y" ? giverOf(j.r) : ""} — ${p.note}`);
	}
}

function write() {
	const rows = [...rowsByEpisode.values()].flat().filter((r) => epOf(r) < reviewedFrom);
	const answers = readAnswers([...new Set(rows.map(epOf))]);
	const blank = rows.filter((r) => !answerOf(r));
	const out = blank.map((r) => {
		const p = proposal(r, answers);
		const notes = [p.note];
		const reassign = p.last_call === "Y" && p.person !== r.person ? p.person : "";
		// What the importer can't take must go to Tim, however sure the model is.
		let held = "";
		if (p.last_call === "Y" && !r.last_call_id) held = "the sheet has no last_call_id on this row, so the import would refuse a Y";
		else if (reassign && !givers(epOf(r)).has(reassign)) held = `the sheet has no Last Call by ${reassign} in this episode, so the import would refuse it`;
		if (p.how === "aside") notes.push("Said in passing");
		if (p.how === "other") notes.push("Brought up by someone else");
		if (held) notes.push(`For Tim: ${held}`);
		return { row_id: r.row_id, last_call: p.last_call, reassign_to: reassign, confidence: p.confidence, note: notes.filter(Boolean).join(". "), fill: !held && fillBands.has(bandOf(p)) ? "yes" : "no", held, band: bandOf(p), rule1: p.rule1 };
	});

	// The sheet as it will be once the filled rows are pasted in must import, with no error it didn't have before.
	const fills = new Map(out.filter((o) => o.fill === "yes").map((o) => [o.row_id, o]));
	const merged = sheet.map((r) => {
		const f = fills.get(r.row_id);
		return f ? { ...r, [ANSWER]: f.last_call, reassign_to: f.reassign_to } : r;
	});
	const before = readReview(sheet, source).errors;
	const added = readReview(merged, source).errors.filter((e) => !before.includes(e));
	if (added.length) {
		console.error(added.join("\n"));
		console.error(`the filled sheet would not import: ${added.length} new errors. Nothing written.`);
		process.exit(1);
	}

	const COLUMNS = ["row_id", "last_call", "reassign_to", "confidence", "note", "fill"] as const;
	const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
	const csv = (cols: readonly string[], list: Record<string, unknown>[]) => [cols.map(esc).join(","), ...list.map((o) => cols.map((c) => esc(String(o[c]))).join(","))].join("\r\n") + "\r\n";
	writeFileSync(args.out!, csv(COLUMNS, out));
	const count = (f: (o: (typeof out)[number]) => boolean) => out.filter(f).length;
	console.log(`wrote ${out.length} rows to ${args.out}: ${fills.size} filled, ${out.length - fills.size} for Tim`);
	for (const b of new Set(out.map((o) => o.band).sort())) console.log(`  ${b}: ${count((o) => o.band === b)} (${count((o) => o.band === b && o.fill === "yes")} filled)`);
	console.log(`  reassigned: ${count((o) => !!o.reassign_to)} (${count((o) => !!o.reassign_to && o.fill === "yes")} filled); held because the import would refuse them: ${count((o) => !!o.held)}; decided by rule 1: ${count((o) => o.rule1)}`);
	console.log(`errors the sheet already has, not from this pass: ${before.length}${before.length ? `\n  ${before.join("\n  ")}` : ""}`);

	// Rows that already have a value are never changed; say where the pass disagrees with them.
	const filled = rows.filter((r) => answerOf(r));
	const differ = filled.filter((r) => {
		const p = proposal(r, answers);
		return p.last_call !== answerOf(r) || (p.last_call === "Y" && p.person !== giverOf(r));
	});
	console.log(`\nrows already filled, left alone: ${filled.length}; the pass disagrees with ${differ.length}:`);
	const list = differ.map((r) => {
		const p = proposal(r, answers);
		return { row_id: r.row_id, link_label: r.link_label, sheet_last_call: answerOf(r), sheet_person: giverOf(r), last_call: p.last_call, person: p.person, confidence: p.confidence, note: p.note };
	});
	for (const o of list) console.log(`  ${o.row_id} ${o.confidence} "${o.link_label.slice(0, 60)}": sheet ${o.sheet_last_call} ${o.sheet_person}; pass ${o.last_call} ${o.person} — ${o.note}`);
	if (args["disagree-out"]) {
		writeFileSync(args["disagree-out"], csv(["row_id", "link_label", "sheet_last_call", "sheet_person", "last_call", "person", "confidence", "note"], list));
		console.log(`wrote them to ${args["disagree-out"]}`);
	}
}
