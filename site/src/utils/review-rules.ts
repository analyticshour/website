// Which listener reviews the home page shows. No imports: test/reviews.test.ts
// loads this file without Astro. reviews.ts reads the collection.

/** The fields of a `reviews` entry that the site uses. */
export type Review = {
	id: string;
	quote: string;
	reviewer: string;
	source?: string | null;
	year?: number | null;
	country?: string | null;
	active?: boolean | null;
};

export const SHOWN = 3;

/**
 * The three reviews for an episode's turn. Oldest entry first (ids sort by when
 * they were made), each turn takes the next three and wraps round, so 12 reviews
 * last four episodes. Never random: the same episode always shows the same
 * three. Fewer than three active reviews: none, so there is never a gap.
 */
export function reviewsInTurn<T extends Review>(all: T[], turn: number): T[] {
	const list = all.filter((r) => r.active !== false && r.quote?.trim() && r.reviewer?.trim()).sort((a, b) => (a.id < b.id ? -1 : 1));
	if (list.length < SHOWN) return [];
	const first = (((turn * SHOWN) % list.length) + list.length) % list.length;
	return Array.from({ length: SHOWN }, (_, i) => list[(first + i) % list.length]);
}

/** The quote without the quotation marks an editor may have typed around it: the page adds them. */
export const bareQuote = (quote: string) => {
	const text = quote.trim();
	const inside = /^[“"]([^“”"]*)[”"]$/.exec(text);
	return inside ? inside[1].trim() : text;
};

/** "Apple Podcasts, Germany · 2021", with whichever parts there are. */
export const reviewOrigin = (r: Review) => [[r.source, r.country].map((s) => s?.trim()).filter(Boolean).join(", "), r.year].filter(Boolean).join(" · ");
