// The old sponsor text in the WordPress show notes: what the import leaves out,
// now that the site shows sponsors itself (decision of Dec 16, issue #41).
// Pure: no I/O.
//
// Left out:
// - A paragraph that only says the episode is "(also) brought to you by" Prism
//   from Ask-Y, or Stape (#287 on).
// - The bare "ObservePoint" and "Conductrics" links that end the links lists of
//   #171 to #201. A link to one of their articles or tools is content: it stays.
//
// Recast's "Measurement Bite" paragraphs (#280 to #289) stay: they say what the
// segment was about. #192's two links are inside a paragraph, so they are
// removed by hand.

import type { LinkRecord } from "./links.ts";
import { blockText, type PTBlock } from "./wp-episode.ts";

const PARAGRAPH = /^This episode is (?:also )?brought to you by (?:Prism from Ask-Y|Stape)\b/;
/** The longest is 240 characters. A longer one has something else run into it. */
const PARAGRAPH_MAX = 300;

export const sponsorParagraph = (b: PTBlock): boolean => {
	if (b._type !== "block" || b.listItem) return false;
	const text = blockText(b).trim();
	return text.length <= PARAGRAPH_MAX && PARAGRAPH.test(text);
};

/** Reads like a sponsor line, whatever the sponsor: one that stays is worth a look. */
export const likeSponsorParagraph = (b: PTBlock): boolean => b._type === "block" && /\bbrought to you by\b/i.test(blockText(b));

const LINK_EPISODES = { first: 171, last: 201 };
const LINKS: Record<string, RegExp> = {
	observepoint: /^https?:\/\/(?:www\.)?observepoint\.com(?:\/request-pages\/analytics-power-hour)?\/?$/i,
	conductrics: /^https?:\/\/(?:www\.)?conductrics\.com\/?$/i,
};

export const sponsorLink = (episodeNumber: number | undefined, link: Pick<LinkRecord, "label" | "url">): boolean =>
	episodeNumber !== undefined && episodeNumber >= LINK_EPISODES.first && episodeNumber <= LINK_EPISODES.last && Boolean(LINKS[link.label.trim().toLowerCase()]?.test(link.url));
