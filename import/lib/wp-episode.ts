// Copied from the spike/import branch, spike/src/lib/wp-episode.ts at
// 3708a37. Changed since: splitNotes() picks links lists by their links
// rather than taking the first list (see import/README.md).

// Parses WordPress/WPBakery episode bodies that were imported into EmDash as
// Portable Text with the shortcodes left in as plain text.
//
// Used by the episode route (to render) and by scripts/scan-episodes.ts (to
// report). Plain TypeScript with erasable syntax only, so Node can run it
// directly with type stripping.

export type PTBlock = { _type: string; _key?: string; [k: string]: unknown };
type Span = { _type: string; text?: string; [k: string]: unknown };

// Real shortcodes in this corpus. Other bracketed text ([laughter],
// [Tim Wilson], [Book], [x+1] ...) is transcript annotation or prose.
export const SHORTCODE_RE = /\[(\/)?(vc_[a-z_]+|templatera|powerpress|blogcomments|embed)(\s[^\]]*)?\]/g;

export type Shortcode = {
	kind: "shortcode";
	name: string;
	closing: boolean;
	attrs: Record<string, string>;
	raw: string;
};
export type Content = { kind: "content"; block: PTBlock };
export type Token = Shortcode | Content;

export function parseAttrs(s: string | undefined): Record<string, string> {
	const attrs: Record<string, string> = {};
	if (!s) return attrs;
	for (const m of s.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|(\S+))/g)) {
		attrs[m[1]] = m[2] ?? m[3] ?? m[4] ?? "";
	}
	return attrs;
}

function shortcodeToken(m: RegExpMatchArray): Shortcode {
	return {
		kind: "shortcode",
		name: m[2],
		closing: Boolean(m[1]),
		attrs: parseAttrs(m[3]),
		raw: m[0],
	};
}

function spanText(b: PTBlock): string {
	const children = (b.children as Span[] | undefined) ?? [];
	return children.map((c) => (c._type === "span" ? (c.text ?? "") : "")).join("");
}

export function blockText(b: PTBlock): string {
	if (b._type === "block") return spanText(b);
	if (b._type === "htmlBlock") return htmlToText(String(b.html ?? ""));
	return "";
}

export function htmlToText(html: string): string {
	return html
		.replace(/<[^>]*>/g, " ")
		.replace(/&nbsp;| /g, " ")
		.replace(/&amp;/g, "&")
		.replace(/\s+/g, " ")
		.trim();
}

function isBlank(b: PTBlock): boolean {
	if (b._type === "block") {
		const children = (b.children as Span[] | undefined) ?? [];
		const hasInline = children.some((c) => c._type !== "span");
		return !hasInline && spanText(b).replace(/ /g, " ").trim() === "";
	}
	if (b._type === "htmlBlock") {
		const html = String(b.html ?? "");
		return htmlToText(html) === "" && !/<(img|iframe|audio|video)\b/i.test(html);
	}
	return false;
}

// Split one PT text block at shortcode positions. Shortcodes are found in the
// block's concatenated text, so one split across spans is still caught.
function splitTextBlock(b: PTBlock, out: Token[]): void {
	const children = (b.children as Span[] | undefined) ?? [];
	const full = spanText(b);
	const matches = [...full.matchAll(SHORTCODE_RE)];
	if (matches.length === 0) {
		if (!isBlank(b)) out.push({ kind: "content", block: b });
		return;
	}
	// Character ranges to cut, with the token to emit at each.
	const cuts = matches.map((m) => ({ start: m.index!, end: m.index! + m[0].length, tok: shortcodeToken(m) }));
	let piece: Span[] = [];
	let pieceNo = 0;
	const flush = () => {
		const block: PTBlock = { ...b, _key: `${b._key ?? "b"}-${pieceNo++}`, children: piece };
		if (!isBlank(block)) out.push({ kind: "content", block });
		piece = [];
	};
	let pos = 0; // offset of the current child's start in `full`
	let cutIdx = 0;
	const emitted = new Set<number>();
	for (const child of children) {
		if (child._type !== "span") {
			piece.push(child);
			continue;
		}
		const text = child.text ?? "";
		const childStart = pos;
		const childEnd = pos + text.length;
		let local = 0; // chars of this child already consumed
		while (cutIdx < cuts.length && cuts[cutIdx].start < childEnd) {
			const cut = cuts[cutIdx];
			if (cut.start > childStart + local) piece.push({ ...child, text: text.slice(local, cut.start - childStart) });
			if (!emitted.has(cutIdx)) {
				flush();
				out.push(cut.tok);
				emitted.add(cutIdx);
			}
			if (cut.end > childEnd) {
				local = text.length; // shortcode continues into the next child
				break;
			}
			local = cut.end - childStart;
			cutIdx++;
		}
		if (local < text.length) piece.push({ ...child, text: text.slice(local) });
		pos = childEnd;
	}
	flush();
}

function splitHtmlBlock(b: PTBlock, out: Token[]): void {
	const html = String(b.html ?? "");
	let last = 0;
	let n = 0;
	const push = (frag: string) => {
		const block: PTBlock = { ...b, _key: `${b._key ?? "h"}-${n++}`, html: frag };
		if (!isBlank(block)) out.push({ kind: "content", block });
	};
	for (const m of html.matchAll(SHORTCODE_RE)) {
		push(html.slice(last, m.index));
		out.push(shortcodeToken(m));
		last = m.index! + m[0].length;
	}
	push(html.slice(last));
}

/** Flatten a PT body into a stream of shortcode tokens and content blocks. */
export function tokenize(body: PTBlock[] | null | undefined): Token[] {
	const out: Token[] = [];
	for (const b of body ?? []) {
		if (b._type === "block") splitTextBlock(b, out);
		else if (b._type === "htmlBlock") splitHtmlBlock(b, out);
		else out.push({ kind: "content", block: b });
	}
	return out;
}

// ---------------------------------------------------------------------------
// Sections

export type Episode = {
	/** Show-notes blocks before the links list. */
	notes: PTBlock[];
	/** Heading just before the first links list (h1-h6, or a line ending in ":"). */
	linksHeading: PTBlock | null;
	/** Every links list in the show notes, with the headings of all but the first. */
	links: PTBlock[];
	/** Show-notes blocks after the first links list that aren't links or the photo credit. */
	notesAfterLinks: PTBlock[];
	photoCredit: PTBlock[];
	/** Title attribute of [vc_toggle], or null if there is no toggle. */
	transcriptTitle: string | null;
	transcript: PTBlock[];
	/** Content outside the show-notes column and the toggle (kept, not dropped). */
	other: PTBlock[];
};

const isList = (b: PTBlock) => b._type === "block" && Boolean(b.listItem);

export function isHeadingLike(b: PTBlock): boolean {
	if (b._type !== "block" || b.listItem) return false;
	const t = blockText(b).trim();
	return t.length > 0 && (/^h[1-6]$/.test(String(b.style ?? "")) || (t.endsWith(":") && t.length < 200));
}

// "Photo by X on Unsplash", "Images courtesy of Superweek.",
// "Image created using DALL-E 2 ...", "U.S. Navy photo by ...".
const PHOTO_CREDIT_RE = /\b(photo|image)s?\b.{0,40}\b(by|courtesy|created|credit)\b|\bunsplash\b/i;
export function isPhotoCredit(b: PTBlock): boolean {
	if (b._type !== "block" || b.listItem) return false;
	const t = blockText(b).trim();
	return t.length < 200 && PHOTO_CREDIT_RE.test(t);
}

const hasLink = (b: PTBlock) => ((b.markDefs as { _type?: string }[] | undefined) ?? []).some((m) => m._type === "link");

/**
 * Index of the heading for a list starting at `i`: the nearest heading-like
 * block before it (images in between are skipped, as images between a links
 * heading and its list belong to the links section), extended upward over
 * heading-like blocks directly above it (an h2 plus an intro line ending in
 * ":"). Returns -1 if there is none. Never looks at or above `floor`'s left.
 */
function headingBefore(blocks: PTBlock[], i: number, floor: number): number {
	let h = i - 1;
	while (h >= floor && blocks[h]._type === "image") h--;
	if (h < floor || !isHeadingLike(blocks[h])) return -1;
	while (h - 1 >= floor && isHeadingLike(blocks[h - 1])) h--;
	return h;
}

/**
 * Split the show-notes column into notes, links and photo credit.
 *
 * A run of list items is a links list when at least one item carries a link
 * and either most items do or it sits right under a heading-like line.
 * Lists without links (or only a stray one) are prose and stay in the notes:
 * older posts often have one ("It seems like a simple couple of questions:"
 * followed by a numbered list) before the real links list. A post can have
 * several links lists, each under its own heading ("References Made in the
 * Show", "Other References in the Episode" ...); all of them are links.
 *
 * notes = everything before the first links list (and its heading);
 * notesAfterLinks = everything after it that isn't another links list, its
 * heading, or the photo credit.
 */
function splitNotes(blocks: PTBlock[]): Pick<Episode, "notes" | "linksHeading" | "links" | "notesAfterLinks" | "photoCredit"> {
	// Runs of list items: [start, end).
	const runs: [number, number][] = [];
	for (let i = 0; i < blocks.length; ) {
		if (!isList(blocks[i])) {
			i++;
			continue;
		}
		let j = i;
		while (j < blocks.length && isList(blocks[j])) j++;
		runs.push([i, j]);
		i = j;
	}
	// Mark the links-list runs plus their headings (and images between them).
	const inLinks = new Set<number>();
	let firstStart = -1;
	let linksHeading: PTBlock | null = null;
	let floor = 0;
	for (const [start, end] of runs) {
		const items = blocks.slice(start, end);
		const linked = items.filter(hasLink).length;
		const h = headingBefore(blocks, start, floor);
		const isLinks = linked > 0 && (linked * 2 > items.length || h !== -1);
		floor = end;
		if (!isLinks) continue;
		const from = h === -1 ? start : h;
		if (firstStart === -1) {
			firstStart = from;
			if (h !== -1) linksHeading = blocks[h];
		}
		// Heading(s), images and the list itself; the first list's top heading
		// is reported separately as linksHeading.
		for (let k = from; k < end; k++) if (blocks[k] !== linksHeading) inLinks.add(k);
	}
	const links = blocks.filter((_, k) => inLinks.has(k));
	const before = firstStart === -1 ? blocks : blocks.slice(0, firstStart);
	const after = firstStart === -1 ? [] : blocks.filter((b, k) => k > firstStart && !inLinks.has(k) && b !== linksHeading);
	// The photo credit sits after the links list (or anywhere, if there is none).
	const pool = firstStart === -1 ? before : after;
	const photoCredit = pool.filter(isPhotoCredit);
	const keep = (bs: PTBlock[]) => bs.filter((b) => !photoCredit.includes(b));
	return {
		notes: firstStart === -1 ? keep(before) : before,
		linksHeading,
		links,
		notesAfterLinks: keep(after),
		photoCredit,
	};
}

/**
 * Assign content to sections by where it sits in the shortcode structure:
 * - inside [vc_toggle] -> transcript
 * - inside the [vc_column_text] that follows [templatera id="2738"] -> show notes
 * - anywhere else -> other (kept, so nothing is silently dropped)
 */
export function parseEpisode(body: PTBlock[] | null | undefined): Episode {
	const tokens = tokenize(body);
	const notesBlocks: PTBlock[] = [];
	const transcript: PTBlock[] = [];
	const other: PTBlock[] = [];
	let transcriptTitle: string | null = null;
	let inToggle = false;
	let inNotes = false;
	let afterNotesTemplate = false;
	const hasWrapper = tokens.some((t) => t.kind === "shortcode" && t.name === "templatera" && t.attrs.id === "2738");

	for (const t of tokens) {
		if (t.kind === "shortcode") {
			if (t.name === "vc_toggle") {
				inToggle = !t.closing;
				if (!t.closing) transcriptTitle = t.attrs.title ?? "";
			} else if (t.name === "templatera") {
				afterNotesTemplate = t.attrs.id === "2738";
			} else if (t.name === "vc_column_text") {
				if (!t.closing && afterNotesTemplate) inNotes = true;
				if (t.closing) inNotes = false;
				afterNotesTemplate = false;
			}
			continue;
		}
		if (inToggle) transcript.push(t.block);
		else if (inNotes || !hasWrapper) notesBlocks.push(t.block);
		else other.push(t.block);
	}
	return { ...splitNotes(notesBlocks), transcriptTitle, transcript, other };
}

/** First line of the WordPress `enclosure` meta is the audio URL. */
export function audioUrl(enclosure: string | null | undefined): string | null {
	const first = (enclosure ?? "").split(/\r?\n/)[0].trim();
	return /^https?:\/\//.test(first) ? first : null;
}
