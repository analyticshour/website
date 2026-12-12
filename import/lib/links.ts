// Turn an episode's links lists (Portable Text list items from
// wp-episode.ts splitNotes) into `links` records. Pure: no I/O.
//
// Rules (decision of Dec 12, recorded in import/README.md):
// - Every list item becomes at least one record, in list order; `position`
//   counts from 1 within the episode.
// - An item with one link: label = the item's whole text, url = that link.
// - An item with several links ("DFP, Splunk"): one record per link, label =
//   that link's own text, in the order they appear.
// - An item with no link: one record, url empty (counted in the report).
// - A leading "(Book) " or "[Book] " is the kind: it maps to one of KINDS by
//   keyword (KIND_RULES) and is removed from the label. A prefix that maps to
//   no kind ("(Google) Data Studio") stays in the label, with no kind.
//   With several links, only the first record gets the kind.

import { blockText, type PTBlock } from "./wp-episode.ts";

/**
 * The select's choices, in the order the admin shows them: the closed list in
 * docs/requirements/last-calls-and-link-types.md. "Website", "Course"
 * and "Other" are for editors and the classifier pass (import/last-calls);
 * the import doesn't assign them.
 */
export const KINDS = [
	"Book",
	"Movie",
	"Article",
	"Video",
	"Podcast",
	"Paper/Research",
	"Tool/Software",
	"Website",
	"Course",
	"Event",
	"Person",
	"Organization",
	"Other",
] as const;
export type Kind = (typeof KINDS)[number];

/**
 * First match wins, tested against the lowercased prefix text. The patterns
 * are the first list's (Dec 12), each now pointing at its kind in the closed
 * list, so the same links get a kind as before:
 * Film or TV → Movie, Paper → Paper/Research, App or tool → Tool/Software,
 * Blog post and Newsletter → Article, Talk → Video, Conference → Event.
 */
export const KIND_RULES: [RegExp, Kind][] = [
	[/podcast/, "Podcast"],
	[/\bted(x)?\b|\btalk\b|presentation|slides|keynote/, "Video"],
	[/book|novel|paperback/, "Book"],
	[/newsletter|substack/, "Article"],
	[/paper|study|report/, "Paper/Research"],
	[/article/, "Article"],
	[/blog|\bpost\b/, "Article"],
	[/movie|film|documentary|docu|tv show|netflix|hulu|series/, "Movie"],
	[/video|youtube/, "Video"],
	[/conference/, "Event"],
	[/event|webinar|meetup/, "Event"],
	[/\bapps?\b|plugin|package|platform/, "Tool/Software"],
	[/\bperson\b|\bprofile\b/, "Person"],
	[/company|organi[sz]ation|non-?profit|\bagency\b/, "Organization"],
];

const PREFIX_RE = /^\s*[[(]([^\])]{1,40})[\])]\s+/;

export function kindOf(prefix: string): Kind | null {
	const p = prefix.toLowerCase();
	for (const [re, kind] of KIND_RULES) if (re.test(p)) return kind;
	return null;
}

export type LinkRecord = {
	position: number;
	label: string;
	url: string;
	kind: Kind | null;
	/** The whole list item's text as written, prefix included (not written to EmDash; the Last Calls pass reads it). */
	item: string;
};

export type LinkStats = {
	items: number;
	records: number;
	noUrl: number;
	multiLinkItems: number;
	/** Prefix as written → count, for prefixes that became a kind. */
	kinds: Map<string, { kind: Kind; count: number }>;
	/** Prefixes left in the label because they name no kind. */
	unmatchedPrefixes: Map<string, number>;
};

export const emptyStats = (): LinkStats => ({
	items: 0,
	records: 0,
	noUrl: 0,
	multiLinkItems: 0,
	kinds: new Map(),
	unmatchedPrefixes: new Map(),
});

type Span = { _type: string; text?: string; marks?: string[] };
type MarkDef = { _key: string; _type: string; href?: string };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Links in an item, in order of appearance, with the text each covers (adjacent spans of one link merge). */
function linksIn(b: PTBlock): { href: string; text: string }[] {
	const defs = new Map(((b.markDefs as MarkDef[] | undefined) ?? []).filter((d) => d._type === "link" && d.href).map((d) => [d._key, d.href!]));
	const out: { key: string; href: string; text: string }[] = [];
	for (const c of (b.children as Span[] | undefined) ?? []) {
		if (c._type !== "span") continue;
		const key = (c.marks ?? []).find((m) => defs.has(m));
		if (!key) continue;
		const last = out.at(-1);
		if (last && last.key === key) last.text += c.text ?? "";
		else out.push({ key, href: defs.get(key)!, text: c.text ?? "" });
	}
	return out.map(({ href, text }) => ({ href, text: clean(text) }));
}

export function linkRecords(links: PTBlock[], stats: LinkStats = emptyStats()): LinkRecord[] {
	const out: LinkRecord[] = [];
	for (const b of links) {
		if (!(b._type === "block" && b.listItem)) continue; // headings of later lists
		stats.items++;
		const item = clean(blockText(b));
		let text = item;
		let kind: Kind | null = null;
		const m = text.match(PREFIX_RE);
		if (m) {
			kind = kindOf(m[1]);
			if (kind) {
				text = text.slice(m[0].length);
				const s = stats.kinds.get(m[1]) ?? { kind, count: 0 };
				s.count++;
				stats.kinds.set(m[1], s);
			} else {
				stats.unmatchedPrefixes.set(m[1], (stats.unmatchedPrefixes.get(m[1]) ?? 0) + 1);
			}
		}
		const found = linksIn(b);
		if (found.length <= 1) {
			if (!found.length) stats.noUrl++;
			out.push({ position: out.length + 1, label: text, url: found[0]?.href ?? "", kind, item });
			continue;
		}
		stats.multiLinkItems++;
		found.forEach((l, i) => {
			// A link whose own text is just the kind prefix ("(Book)") falls back to the item text.
			const label = l.text && !PREFIX_RE.test(l.text + " ") ? l.text : text;
			out.push({ position: out.length + 1, label, url: l.href, kind: i === 0 ? kind : null, item });
		});
	}
	stats.records += out.length;
	return out;
}
