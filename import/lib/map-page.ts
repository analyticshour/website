// WordPress pages -> EmDash `pages` entries, for import/pages.ts.
//
// The raw import holds each page as Portable Text with the page-builder
// shortcodes left as text, like the episodes, so it goes through the same
// expandHtmlBlocks() and tokenize(). Shortcodes become ordinary blocks that
// can be edited in the admin, or are dropped (layout only).
//
// EmDash's WordPress importer also lost a few things (iframes, a feed:// link,
// underlines, headings merged into a paragraph). REPAIRS puts them back, as
// they were on the live site on Dec 12 2026. A repair that no longer finds its
// place stops the import.

import { expandHtmlBlocks } from "./html-blocks.ts";
import { blockText, tokenize, type PTBlock } from "./wp-episode.ts";

type Span = { _type: string; _key?: string; text?: string; marks?: string[] };
type MarkDef = { _key: string; _type: string; href?: string };

export type PageSpec = { source: string; slug: string };

/** The pages to bring over (hub doc, "WordPress pages", decided Dec 12). */
export const PAGES: PageSpec[] = [
	{ source: "welcome", slug: "about" },
	...["faq", "subscribe", "propose-a-topic", "propose-a-topic-confirmation", "privacy-policy", "advice", "survey", "plus"].map((slug) => ({ source: slug, slug })),
];

/**
 * The survey dataset: uploaded through the page's `attachment` field, and
 * linked by the route that redirects to whatever that field holds
 * (site/src/pages/survey/listener-survey-2024-data.xlsx.ts).
 */
export const DATASET = {
	page: "survey",
	source: "http://analyticshour.io/wp-content/uploads/2025/01/Analytics-Power-Hour-2024-Listener-Survey-Data-anonymized-.xlsx",
	route: "/survey/listener-survey-2024-data.xlsx",
};

/** Point links to the dataset's WordPress copy at its route. */
export const linkDataset = (blocks: PTBlock[]): PTBlock[] =>
	blocks.map((b) => {
		const defs = (b.markDefs as MarkDef[] | undefined) ?? [];
		return defs.some((d) => d.href === DATASET.source) ? { ...b, markDefs: defs.map((d) => (d.href === DATASET.source ? { ...d, href: DATASET.route } : d)) } : b;
	});

export type MappedPage = { slug: string; source: string; title: string; seoTitle: string | null; publishedAt: string; content: PTBlock[]; notes: string[] };

const spans = (b: PTBlock) => (b.children as Span[] | undefined) ?? [];
const textBlock = (key: string, style: string, text: string): PTBlock => ({
	_type: "block",
	_key: key,
	style,
	markDefs: [],
	children: [{ _type: "span", _key: `${key}-s`, text, marks: [] }],
});

/** Trim a text block's ends, drop empty spans and unused link definitions. */
export function tidy(b: PTBlock): PTBlock {
	if (b._type !== "block") return b;
	const kids = spans(b).map((c) => ({ ...c, marks: c.marks ?? [] }));
	while (kids.length && !(kids[0].text ?? "").trim()) kids.shift();
	while (kids.length && !(kids.at(-1)!.text ?? "").trim()) kids.pop();
	if (kids.length) {
		kids[0].text = kids[0].text!.trimStart();
		kids.at(-1)!.text = kids.at(-1)!.text!.trimEnd();
	}
	const used = new Set(kids.flatMap((c) => c.marks));
	const defs = ((b.markDefs as MarkDef[] | undefined) ?? []).filter((d) => used.has(d._key));
	return { ...b, children: kids.filter((c) => c.text), markDefs: defs };
}

/** Blocks for the shortcodes that carry content; the rest are layout. */
function convert(body: PTBlock[], slug: string, notes: string[]): PTBlock[] {
	const out: PTBlock[] = [];
	const dropped = new Set<string>();
	let n = 0;
	for (const t of tokenize(body)) {
		const key = `${slug}-sc${n++}`;
		if (t.kind === "content") {
			if (/^\s*\[gravityform\b[^\]]*\]\s*$/.test(blockText(t.block))) notes.push("form left out: to be wired up later (#51)");
			else out.push(tidy(t.block));
		} else if (t.name === "vc_toggle" && !t.closing) {
			out.push(textBlock(key, "h2", (t.attrs.title ?? "").replace(/``/g, '"').trim()));
		} else if (t.name === "vc_tta_section" && !t.closing) {
			out.push(textBlock(key, "h3", (t.attrs.title ?? "").trim()));
		} else if (t.name === "vc_btn") {
			const url = decodeURIComponent(/(?:^|\|)url:([^|]*)/.exec(t.attrs.link ?? "")?.[1] ?? "");
			if (!url) throw new Error(`${slug}: a button has no link`);
			const b = textBlock(key, "normal", t.attrs.title ?? "");
			spans(b)[0].marks = [`${key}-l`];
			b.markDefs = [{ _type: "link", _key: `${key}-l`, href: url }];
			out.push(b);
		} else if (t.name === "templatera") {
			dropped.add(`sidebar template ${t.attrs.id}`);
		} else if (!/^vc_(row|column|row_inner|column_inner|column_text|empty_space|separator|toggle|tta_accordion|tta_section)$/.test(t.name)) {
			throw new Error(`${slug}: no rule for [${t.name}]`);
		}
	}
	for (const d of dropped) notes.push(`${d} left out`);
	return out.filter((b) => b._type !== "block" || spans(b).length > 0);
}

// ---------------------------------------------------------------------------
// Repairs

type Repair = (blocks: PTBlock[]) => PTBlock[];

/** Index of the one block whose text matches; anything else is an error. */
function only(blocks: PTBlock[], what: string, f: (text: string, b: PTBlock) => boolean): number {
	const hits = blocks.flatMap((b, i) => (f(blockText(b).replace(/\u00a0/g, " "), b) ? [i] : []));
	if (hits.length !== 1) throw new Error(`repair "${what}": expected one block, found ${hits.length}`);
	return hits[0];
}

const iframe = (key: string, src: string, title: string, width: number, height: number): PTBlock => ({ _type: "iframe", _key: key, src, title, width, height, allowFullscreen: true });

/** Put a lost iframe back after the block that starts with `after`. */
const embedAfter =
	(after: string, src: string, title: string, width: number, height: number): Repair =>
	(blocks) => {
		const i = only(blocks, after, (t) => t.startsWith(after));
		return blocks.toSpliced(i + 1, 0, iframe(`${blocks[i]._key}-embed`, src, title, width, height));
	};
const giphy = (after: string, id: string, width: number, height: number) => embedAfter(after, `https://giphy.com/embed/${id}`, "Animated GIF", width, height);

/** The hosts in WordPress's "Your Hosts" section on About, each a picture, a name and a job. */
const ABOUT_HOSTS = ["Michael Helbling", "Moe Kiss", "Tim Wilson", "Julie Hoyer", "Val Kroll"];

const REPAIRS: Record<string, { note: string; run: Repair }[]> = {
	about: [
		{
			note: '"Your Hosts" section replaced with a link to /hosts/',
			// The section is the rest of the page. Anything unexpected in it stops the import.
			run: (blocks) => {
				const i = only(blocks, "Your Hosts", (t, b) => b.style === "h2" && t === "Your Hosts");
				const shape = blocks.slice(i + 1).map((b) => (b._type === "image" ? "image" : b.style === "h3" ? blockText(b).trim() : b._type === "block" && b.style === "normal" ? "text" : `${b._type} ${b.style}`));
				const expected = ABOUT_HOSTS.flatMap((name) => ["image", name, "text"]);
				if (JSON.stringify(shape) !== JSON.stringify(expected)) throw new Error(`Your Hosts: expected ${expected.join(", ")}; found ${shape.join(", ")}`);
				const key = `${blocks[i]._key}-link`;
				const line = textBlock(key, "normal", "Meet the hosts");
				spans(line)[0].marks = [`${key}-l`];
				line.markDefs = [{ _type: "link", _key: `${key}-l`, href: "/hosts/" }];
				return [...blocks.slice(0, i), line];
			},
		},
	],
	faq: [
		{
			note: 'YouTube video restored under "Rock, Flag, and"',
			run: embedAfter('What\'s with the "Rock, Flag, and "', "https://www.youtube.com/embed/nQd7g565e2I", "Rock Flag & Eagle (YouTube video)", 560, 315),
		},
		{
			note: '"Click on a question:" removed: the answers are no longer collapsed',
			run: (blocks) => blocks.toSpliced(only(blocks, "click line", (t) => t === "Click on a question:"), 1),
		},
	],
	subscribe: [
		{
			note: "RSS feed link restored (was feed://, now https://)",
			run: (blocks) => {
				const i = only(blocks, "RSS link", (t) => t.startsWith("Or, just grab the RSS feed"));
				const defs = blocks[i].markDefs as MarkDef[];
				if (defs.length !== 1 || defs[0].href) throw new Error("RSS link: expected one empty link");
				return blocks.with(i, { ...blocks[i], markDefs: [{ ...defs[0], href: "https://analyticshour.libsyn.com/rss" }] });
			},
		},
	],
	"privacy-policy": [
		{
			note: "two headings and a paragraph break restored at the end",
			run: (blocks) => {
				const i = only(blocks, "privacy tail", (t) => t.startsWith("Visitor comments may be checked"));
				const b = blocks[i];
				const heads = ["Analytics Power Hour Librarian (AI assistant connector)", "Contact Information"];
				const groups: { style: string; kids: Span[] }[] = [{ style: "normal", kids: [] }];
				for (const c of spans(b)) {
					const head = heads.includes(c.text ?? "");
					if (head || groups.at(-1)!.style === "h3" || c.text?.startsWith("In short: ")) groups.push({ style: head ? "h3" : "normal", kids: [] });
					groups.at(-1)!.kids.push(c);
				}
				if (groups.length !== 6) throw new Error(`privacy tail: expected 6 parts, found ${groups.length}`);
				return blocks.toSpliced(i, 1, ...groups.map((g, k) => tidy({ ...b, _key: `${b._key}-p${k}`, style: g.style, children: g.kids })));
			},
		},
	],
	advice: [
		{ note: "4 Giphy embeds restored", run: giphy("The kicker:", "6MrQAiLvsjZCbhTfXA", 480, 240) },
		{ note: "", run: giphy("Step 1:", "lELRD773cY7Sg", 480, 258) },
		{ note: "", run: giphy("Step 2:", "l0HlNHOuBXJkMsJ7W", 480, 330) },
		{ note: "", run: giphy("Step 3:", "aNqEFrYVnsS52", 480, 270) },
		{
			note: 'underline restored on "will" (twice)',
			run: (blocks) => {
				let n = 0;
				const out = blocks.map((b) =>
					blockText(b).startsWith("The legal stuff") ? { ...b, children: spans(b).map((c) => (c.text === "will" ? (n++, { ...c, marks: ["underline"] }) : c)) } : b,
				);
				if (n !== 2) throw new Error(`underlines: expected 2, found ${n}`);
				return out;
			},
		},
	],
	plus: [{ note: "Giphy embed restored", run: giphy("But...we appreciate", "3orif51nFygcGCGPmg", 480, 364) }],
};

// ---------------------------------------------------------------------------

export type RawPage = { slug: string; status: string; title: string; content: string; published_at: string };

export function mapPage(row: RawPage, spec: PageSpec): MappedPage {
	const notes: string[] = [];
	const { body } = expandHtmlBlocks(JSON.parse(row.content) as PTBlock[]);
	let blocks = convert(body, spec.slug, notes);
	for (const r of REPAIRS[spec.slug] ?? []) {
		blocks = r.run(blocks);
		if (r.note) notes.push(r.note);
	}
	if (spec.slug === DATASET.page) {
		const linked = linkDataset(blocks);
		if (linked.every((b, i) => b === blocks[i])) throw new Error(`${spec.slug}: no link to the dataset`);
		blocks = linked;
		notes.push(`dataset link goes to ${DATASET.route}`);
	}
	// The page shows its title as the h1, so the body's leading h1 becomes the
	// title; the WordPress title stays as the browser-tab title when it differs.
	const first = blocks.shift();
	if (first?._type !== "block" || first.style !== "h1") throw new Error(`${spec.slug}: the page doesn't start with an h1`);
	const title = blockText(first).trim();
	if (title !== row.title) notes.push(`title is the on-page heading; the WordPress title "${row.title}" is the SEO title`);
	blocks = blocks.map((b) => (b._type === "block" && b.style === "h1" ? { ...b, style: "h2" } : b));
	const left = blocks.filter((b) => /\[\/?(vc_|templatera|gravityform)/.test(blockText(b)));
	if (left.length) throw new Error(`${spec.slug}: shortcode left in the text: ${blockText(left[0]).slice(0, 120)}`);
	return { slug: spec.slug, source: spec.source, title, seoTitle: title === row.title ? null : row.title, publishedAt: row.published_at, content: blocks, notes };
}
