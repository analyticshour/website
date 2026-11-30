// Scan every published post and report how its body differs from the usual
// WPBakery episode wrapper. Read-only: opens data.db with readOnly: true.
//
// Run from spike/:  node scripts/scan-episodes.ts [path/to/data.db]
// Writes reports/episode-scan.md and prints the summary.
//
// Uses the same tokenizer/parser as the episode route (src/lib/wp-episode.ts),
// so the report describes what the site actually renders.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import { tokenize, parseEpisode, blockText, audioUrl, SHORTCODE_RE, type PTBlock, type Shortcode } from "../src/lib/wp-episode.ts";

const dbPath = process.argv[2] ?? "data.db";
const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db
	.prepare("SELECT slug, title, published_at, content, enclosure FROM ec_posts WHERE status = 'published' AND deleted_at IS NULL ORDER BY published_at")
	.all() as { slug: string; title: string; published_at: string; content: string; enclosure: string | null }[];

// The usual wrapper, as shortcode tags in order. Show notes go inside the
// [vc_column_text] after templatera#2738; the transcript inside [vc_toggle].
const CANONICAL = [
	"vc_row", "vc_column", "templatera#2730", "vc_column_text", "powerpress", "/vc_column_text",
	"templatera#2738", "vc_column_text", /* show notes */ "/vc_column_text",
	"vc_separator", "vc_toggle", /* transcript */ "/vc_toggle",
	"vc_separator", "vc_column_text", "blogcomments", "/vc_column_text", "templatera#2732", "/vc_column",
	"vc_column", "templatera#2731", "/vc_column", "/vc_row",
];
const EMPTY_LEADING_ROW = ["vc_row", "vc_column", "vc_column_text", "/vc_column_text", "/vc_column", "/vc_row"];
const TOGGLE_TITLE = "Episode Transcript";
const LINKS_HEADING = "Links to Resources Mentioned in the Show";
const WRAPPER_NAMES = /^(vc_[a-z_]+|templatera|powerpress)$/;

const tagOf = (t: Shortcode) => (t.closing ? "/" : "") + t.name + (t.name === "templatera" ? `#${t.attrs.id ?? "?"}` : "");

// Minimal LCS diff: which tags are missing from / extra to the canonical list.
function diff(actual: string[], expected: string[]): string[] {
	const n = actual.length, m = expected.length;
	const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
	for (let i = n - 1; i >= 0; i--)
		for (let j = m - 1; j >= 0; j--)
			L[i][j] = actual[i] === expected[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
	const out: string[] = [];
	let i = 0, j = 0;
	while (i < n || j < m) {
		if (i < n && j < m && actual[i] === expected[j]) { i++; j++; }
		else if (j < m && (i === n || L[i][j + 1] >= L[i + 1][j])) out.push(`missing [${expected[j++]}]`);
		else out.push(`extra [${actual[i++]}]`);
	}
	return out;
}

// Shortcodes whose text runs across more than one span (e.g. half of it bold).
function splitAcrossSpans(body: PTBlock[]): number {
	let n = 0;
	for (const b of body) {
		if (b._type !== "block") continue;
		const spans = ((b.children as { _type: string; text?: string }[]) ?? []).filter((c) => c._type === "span");
		const bounds: number[] = [];
		let pos = 0;
		for (const s of spans) bounds.push((pos += (s.text ?? "").length));
		const full = spans.map((s) => s.text ?? "").join("");
		for (const m of full.matchAll(SHORTCODE_RE)) {
			const start = m.index!, end = start + m[0].length;
			if (bounds.some((x) => x > start && x < end)) n++;
		}
	}
	return n;
}

type Result = { slug: string; title: string; structural: string[]; content: string[] };
const results: Result[] = [];
const otherShortcodes = new Map<string, Set<string>>();
const toggleAttrVariants = new Map<string, number>();
const toggleTitles = new Map<string, number>();
const linksHeadings = new Map<string, number>();
let spanSplitTotal = 0;
const spanSplitPosts: string[] = [];

for (const r of rows) {
	const body = (JSON.parse(r.content ?? "[]") ?? []) as PTBlock[];
	const tokens = tokenize(body);
	const shortcodes = tokens.filter((t): t is Shortcode => t.kind === "shortcode");
	const ep = parseEpisode(body);
	const structural: string[] = [];
	const content: string[] = [];

	for (const s of shortcodes) {
		if (!WRAPPER_NAMES.test(s.name)) {
			if (!otherShortcodes.has(s.name)) otherShortcodes.set(s.name, new Set());
			otherShortcodes.get(s.name)!.add(r.slug);
		}
	}

	// --- Structure (shortcode skeleton) ---
	let tags = shortcodes.filter((s) => s.name !== "embed").map(tagOf);
	if (shortcodes.length === 0) structural.push("no shortcodes at all");
	else {
		// An empty [vc_row]…[/vc_row] (no content inside) before the real one.
		const firstClose = tags.indexOf("/vc_row");
		const toks = tokens.filter((t) => !(t.kind === "shortcode" && t.name === "embed"));
		const closeTok = toks.findIndex((t) => t.kind === "shortcode" && tagOf(t) === "/vc_row");
		if (tags[0] === "vc_row" && firstClose > 0 && firstClose < tags.indexOf("templatera#2730") && toks.slice(0, closeTok).every((t) => t.kind === "shortcode")) {
			structural.push(`extra empty row before the wrapper: ${tags.slice(0, firstClose + 1).map((t) => `[${t}]`).join("")}`);
			tags = tags.slice(firstClose + 1);
		}
		const isPrefix = tags.length < CANONICAL.length && tags.every((t, i) => t === CANONICAL[i]);
		const d = tags.length === 0 || isPrefix ? [] : diff(tags, CANONICAL);
		if (tags.length === 0) structural.push("no WPBakery wrapper at all");
		else if (isPrefix) structural.push(`wrapper stops after [${tags[tags.length - 1]}] (nothing after it, no closing tags)`);
		const missing = d.filter((x) => x.startsWith("missing ")).map((x) => x.slice(8));
		const extra = d.filter((x) => x.startsWith("extra ")).map((x) => x.slice(6));
		for (const t of new Set([...missing, ...extra])) {
			const nm = missing.filter((x) => x === t).length;
			const ne = extra.filter((x) => x === t).length;
			const moved = Math.min(nm, ne);
			const times = (n: number) => (n > 1 ? ` ×${n}` : "");
			if (moved) structural.push(`${t} in a different position${times(moved)}`);
			if (nm > moved) structural.push(`missing ${t}${times(nm - moved)}`);
			if (ne > moved) structural.push(`extra ${t}${times(ne - moved)}`);
		}
	}
	if (shortcodes.some((s) => s.name === "embed")) structural.push("contains [embed]");
	if (body.some((b) => b._type === "htmlBlock")) structural.push("shortcodes inside raw-HTML block (htmlBlock)");

	const toggle = shortcodes.find((s) => s.name === "vc_toggle" && !s.closing);
	if (toggle) {
		if (toggle.attrs.title !== TOGGLE_TITLE) structural.push(`toggle title is "${toggle.attrs.title ?? ""}"`);
		toggleTitles.set(toggle.attrs.title ?? "(none)", (toggleTitles.get(toggle.attrs.title ?? "(none)") ?? 0) + 1);
		const attrs = Object.keys(toggle.attrs).join(" ");
		toggleAttrVariants.set(attrs, (toggleAttrVariants.get(attrs) ?? 0) + 1);
	}

	const split = splitAcrossSpans(body);
	if (split) {
		spanSplitTotal += split;
		spanSplitPosts.push(r.slug);
	}

	// --- Content placement ---
	if (!toggle) content.push("no transcript");
	else if (ep.transcript.length === 0) content.push("transcript toggle is empty");
	if (ep.other.length) content.push("content outside the show-notes column and the transcript");
	if (ep.notes.length === 0 && ep.links.length === 0) content.push("no show notes");

	if (ep.links.length === 0) content.push("no links list");
	else if (!ep.linksHeading) content.push("links list has no heading");
	else {
		const h = blockText(ep.linksHeading).trim();
		linksHeadings.set(h, (linksHeadings.get(h) ?? 0) + 1);
		if (h !== LINKS_HEADING) content.push("links heading worded differently");
	}
	if (ep.notesAfterLinks.length) content.push("more show-notes content after the links list");
	if (ep.photoCredit.length === 0) content.push("no photo credit");
	if (!audioUrl(r.enclosure)) content.push("no audio URL in enclosure");

	results.push({ slug: r.slug, title: r.title, structural, content });
}

// ---------------------------------------------------------------------------
// Report

const N = results.length;
const structOk = results.filter((r) => r.structural.length === 0);
const fullOk = structOk.filter((r) => r.content.length === 0);
const placementLabels = new Set(["no transcript", "transcript toggle is empty", "content outside the show-notes column and the transcript", "no show notes"]);
const structAndPlacementOk = structOk.filter((r) => !r.content.some((c) => placementLabels.has(c)));

const countBy = (pick: (r: Result) => string[]) => {
	const m = new Map<string, string[]>();
	for (const r of results) for (const k of pick(r)) m.set(k, [...(m.get(k) ?? []), r.slug]);
	return [...m].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
};
const groupBy = (pick: (r: Result) => string[]) => {
	const m = new Map<string, string[]>();
	for (const r of results) {
		const k = pick(r).join(" + ") || "(matches)";
		m.set(k, [...(m.get(k) ?? []), r.slug]);
	}
	return [...m].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
};
const slugList = (s: string[], max = 12) => s.slice(0, max).map((x) => `\`${x}\``).join(", ") + (s.length > max ? `, … (+${s.length - max})` : "");

const lines: string[] = [];
const p = (s = "") => lines.push(s);
p("# Episode body scan");
p();
p(`Source: \`${dbPath}\`, ${N} published posts. Generated ${new Date().toISOString()} by \`scripts/scan-episodes.ts\`.`);
p();
p("## The wrapper being matched");
p();
p("```");
p(CANONICAL.map((t) => `[${t.replace(/#(\d+)/, ' id="$1"')}]`).join("")
	.replace('[vc_column_text][/vc_column_text][vc_separator]', '[vc_column_text] …show notes… [/vc_column_text][vc_separator]')
	.replace("[vc_toggle][/vc_toggle]", `[vc_toggle title="${TOGGLE_TITLE}"] …transcript… [/vc_toggle]`));
p("```");
p();
p("Show notes = notes, then a links heading + bulleted list, then a photo credit. Attribute values other than `templatera id` and the toggle `title` are ignored (they vary by `.vc_custom_…` CSS ids).");
p();
p("## Headline numbers");
p();
p(`| Check | Posts | of ${N} |`);
p("|---|---:|---:|");
p(`| Shortcode structure matches the wrapper exactly | ${structOk.length} | ${((structOk.length / N) * 100).toFixed(1)}% |`);
p(`| …and has non-empty notes + transcript with nothing outside them | ${structAndPlacementOk.length} | ${((structAndPlacementOk.length / N) * 100).toFixed(1)}% |`);
p(`| …and links heading is exactly "${LINKS_HEADING}", photo credit present, nothing after the links, audio URL present | ${fullOk.length} | ${((fullOk.length / N) * 100).toFixed(1)}% |`);
p();
p("## Structural differences (shortcodes)");
p();
p("A post can appear under more than one row.");
p();
p("| Difference | Posts | Examples |");
p("|---|---:|---|");
for (const [k, s] of countBy((r) => r.structural)) p(`| ${k} | ${s.length} | ${slugList(s, 5)} |`);
p();
p("### Grouped by exact combination (each post counted once)");
p();
p("| Combination | Posts | Slugs |");
p("|---|---:|---|");
for (const [k, s] of groupBy((r) => r.structural)) p(`| ${k} | ${s.length} | ${k === "(matches)" ? "—" : slugList(s, 40)} |`);
p();
p("## Content differences (inside a well-formed or malformed wrapper)");
p();
p("| Difference | Posts | Examples |");
p("|---|---:|---|");
for (const [k, s] of countBy((r) => r.content)) p(`| ${k} | ${s.length} | ${slugList(s, 5)} |`);
p();
p("### Grouped by exact combination (structure + content, each post counted once)");
p();
p("| Combination | Posts | Slugs |");
p("|---|---:|---|");
for (const [k, s] of groupBy((r) => [...r.structural, ...r.content])) p(`| ${k} | ${s.length} | ${slugList(s, 40)} |`);
p();
p("## Shortcode names other than vc_*, templatera and powerpress");
p();
p("| Shortcode | Posts |");
p("|---|---:|");
for (const [k, s] of [...otherShortcodes].sort((a, b) => b[1].size - a[1].size)) p(`| \`[${k}]\` | ${s.size}${s.size < 5 ? ` (${slugList([...s])})` : ""} |`);
p();
p("Bracketed text that is **not** a shortcode and was left alone: transcript speaker labels (`[Tim Wilson]`, `[Michael Helbling]` …), stage directions (`[laughter]`, `[music]`, `[chuckle]`, `[overlapping conversation]`, `[video playback]` …), link-list labels (`[Book]`, `[Article]`, `[Podcast]` …) and prose (`[x+1]`, `[insert totally unrelated field of study]`).");
p();
p("## Other detail");
p();
p(`- \`[vc_toggle]\` titles: ${[...toggleTitles].map(([k, v]) => `"${k}" ×${v}`).join("; ")} (posts with no toggle: ${N - [...toggleTitles.values()].reduce((a, b) => a + b, 0)})`);
p(`- \`[vc_toggle]\` attribute sets: ${[...toggleAttrVariants].map(([k, v]) => `\`${k}\` ×${v}`).join("; ")}`);
p(`- Shortcodes split across text spans: ${spanSplitTotal} in ${spanSplitPosts.length} posts${spanSplitPosts.length ? ` (${slugList(spanSplitPosts)})` : ""}`);
p(`- Distinct links headings: ${linksHeadings.size}. Top 10:`);
for (const [h, c] of [...linksHeadings].sort((a, b) => b[1] - a[1]).slice(0, 10)) p(`  - ${c} × "${h}"`);
p();

mkdirSync("reports", { recursive: true });
writeFileSync("reports/episode-scan.md", lines.join("\n"));
console.log(lines.join("\n"));
