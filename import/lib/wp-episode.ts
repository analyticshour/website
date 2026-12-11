// Copied unchanged (below this header) from the spike/import branch,
// spike/src/lib/wp-episode.ts at 3708a37. Keep the two in step until the
// spike is retired.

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
	/** Heading just before the links list (h1-h6, or a line ending in ":"). */
	linksHeading: PTBlock | null;
	/** The first run of list items in the show notes. */
	links: PTBlock[];
	/** Show-notes blocks after the links list, other than the photo credit. */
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

function splitNotes(blocks: PTBlock[]): Pick<Episode, "notes" | "linksHeading" | "links" | "notesAfterLinks" | "photoCredit"> {
	const first = blocks.findIndex(isList);
	let before = first === -1 ? blocks : blocks.slice(0, first);
	let links: PTBlock[] = [];
	let after: PTBlock[] = [];
	let linksHeading: PTBlock | null = null;
	if (first !== -1) {
		let end = first;
		while (end < blocks.length && isList(blocks[end])) end++;
		links = blocks.slice(first, end);
		after = blocks.slice(end);
		// Heading = nearest block before the list, skipping images; images
		// between the heading and the list stay with the links section.
		let h = before.length - 1;
		while (h >= 0 && before[h]._type === "image") h--;
		if (h >= 0 && isHeadingLike(before[h])) {
			linksHeading = before[h];
			links = [...before.slice(h + 1), ...links];
			before = before.slice(0, h);
		}
	}
	// The photo credit sits after the links list (or anywhere, if there is no list).
	const pool = first === -1 ? before : after;
	const photoCredit = pool.filter(isPhotoCredit);
	const keep = (bs: PTBlock[]) => bs.filter((b) => !photoCredit.includes(b));
	return {
		notes: first === -1 ? keep(before) : before,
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
