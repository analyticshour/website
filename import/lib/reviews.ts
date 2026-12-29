// The listener reviews that import/reviews.ts copies from Apple Podcasts: how a
// row of import/data/reviews.json picks the words of a review. No imports but
// node's own, so reviews.test.ts can load it.
import { createHash } from "node:crypto";

/** One review of import/data/reviews.json. `words`: from (counted from 0) up to, not including, to. */
export type Pick = { reviewer: string; feed: string; country: string; id: string; sha256: string; words: [number, number][] };
/** One review as Apple's feed gives it. */
export type FeedReview = { id: string; reviewer: string; year: number; text: string };

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** The chosen words, exactly as written, with … between two passages. Line breaks become spaces. */
export function excerpt(text: string, words: [number, number][]): string {
	const all = text.trim().split(/\s+/);
	let last = 0;
	return words
		.map(([from, to]) => {
			if (!(from >= last && to > from && to <= all.length)) throw new Error(`words ${from} to ${to} aren't in a review of ${all.length} words`);
			last = to;
			return all.slice(from, to).join(" ");
		})
		.join(" … ");
}

/** The reviews in one page of Apple's customer review feed (JSON). A feed with one review has no list. */
export function readFeed(json: any): FeedReview[] {
	const entries = [json?.feed?.entry ?? []].flat();
	return entries
		.filter((e: any) => e?.["im:rating"])
		.map((e: any) => ({ id: String(e.id.label), reviewer: String(e.author.name.label), year: Number(String(e.updated.label).slice(0, 4)), text: String(e.content.label) }));
}

/** The admin entry for a chosen review. Throws if the review isn't the one that was read and chosen. */
export function entryFor(pick: Pick, reviews: FeedReview[]) {
	const r = reviews.find((x) => x.id === pick.id);
	if (!r) throw new Error("not in Apple's feed any more");
	if (r.reviewer !== pick.reviewer) throw new Error(`the name on it is now "${r.reviewer}"`);
	if (sha256(r.text) !== pick.sha256) throw new Error("its text has changed since it was chosen");
	return { quote: excerpt(r.text, pick.words), reviewer: r.reviewer, source: "Apple Podcasts", year: r.year, country: pick.country, active: true };
}
