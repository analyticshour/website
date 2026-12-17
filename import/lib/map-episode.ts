// Map one raw WordPress post (as imported into the scratch database) to an
// entry of the clean `episodes` collection. Pure: no I/O. The rules are the
// content model's (issue #12) plus the decisions recorded in import/README.md.

import { parseEpisode, blockText, audioUrl, isPhotoCredit, type PTBlock } from "./wp-episode.ts";
import { expandHtmlBlocks } from "./html-blocks.ts";
import { tidy } from "./map-page.ts";
import { linkRecords, type LinkRecord, type LinkStats } from "./links.ts";
import { likeSponsorParagraph, sponsorParagraph } from "./sponsor-text.ts";
import { dropReason, episodeTopics } from "./topics.ts";

export type RawPost = {
	slug: string;
	title: string;
	status: string; // published | draft | scheduled
	published_at: string | null;
	scheduled_at: string | null;
	content: string | null; // Portable Text JSON
	enclosure: string | null;
	featured_image: string | null; // JSON {src,...} pointing at the raw import's media
	seo_description: string | null;
	tags: string | null; // JSON array of WordPress tag names
};

export type EpisodeData = {
	title: string;
	legacy_path?: string;
	episode_number?: number;
	audio_url?: string;
	featured_image?: Record<string, unknown>;
	show_notes?: PTBlock[];
	/** Rich text: the credit line(s) with their links, as WordPress has them. */
	photo_credit?: PTBlock[];
	transcript?: PTBlock[];
	transcript_source: "legacy_machine" | "none";
};

export type Mapped = {
	slug: string;
	status: "published" | "draft" | "scheduled";
	publishedAt: string | null;
	scheduledAt: string | null;
	data: EpisodeData;
	seoDescription: string | null;
	/** Topic slugs (lib/topics.ts), assigned in the `topics` taxonomy. */
	topics: string[];
	/** Facts for the report, not written to EmDash. */
	info: {
		kind: "numbered" | "bonus" | "rebroadcast" | "other";
		featuredImageSrc: string | null;
		/** Inline images kept in show_notes, still pointing at the source (transform.ts resolves them). */
		inlineImages: number;
		linksCount: number;
		/** The links-list items as `links` records (lib/links.ts), in list order. */
		links: LinkRecord[];
		/** Old sponsor paragraphs left out of show_notes (lib/sponsor-text.ts), as text. */
		sponsorParagraphs: string[];
		/** Yoast seo_description as found, trimmed ("" if none). */
		seoDescriptionSource: string;
		issues: string[];
	};
};

export type Skip = { slug: string; title: string; status: string; reason: string };

/** Drafts whose body text is shorter than this are skipped (decision of Dec 11). */
export const MIN_DRAFT_BODY_CHARS = 1000;
/** Before #151 (published 2020-10-06) photos were Tim's (decision of Dec 11: by date). */
export const TIM_PHOTO_CREDIT_BEFORE = "2020-10-06";
export const TIM_PHOTO_CREDIT = "Tim Wilson";

/** A paragraph of plain text, keyed after `key`. */
const plainBlock = (key: string, text: string): PTBlock => ({
	_type: "block",
	_key: key,
	style: "normal",
	markDefs: [],
	children: [{ _type: "span", _key: `${key}-s`, text, marks: [] }],
});
/** Yoast values longer than this are episode blurbs, not meta descriptions: left out (decision of Dec 11). */
export const SEO_DESCRIPTION_MAX = 200;

// "#308: X", "Episode #139: X" and "#195 - X". Rebroadcasts ("#110 (Rebroadcast): X") don't match.
const NUMBERED_RE = /^(?:Episode\s+)?#(\d+)\s*(?::|\s-|\s–)\s*/;
const REBROADCAST_RE = /^#\d+\s*\(Rebroadcast\)/i;
const BONUS_RE = /^\(Bonus\)|^Video Bonus:/i;
const BLUBRRY_RE = /^https?:\/\/media\.blubrry\.com\/[^/]+\/(?:p\/)?/i;

export function parseBody(content: string | null): PTBlock[] {
	if (!content) return [];
	const v = JSON.parse(content);
	return Array.isArray(v) ? v : [];
}

export function bodyTextLength(body: PTBlock[]): number {
	return body.map(blockText).join("\n").trim().length;
}

// Portable Text arrays as EmDash stores them: every block keeps its _key, and
// keys are made unique within one field (the tokenizer can repeat a key when a
// block is split, and two sections can share a source block's key).
function withUniqueKeys(blocks: PTBlock[]): PTBlock[] {
	const seen = new Map<string, number>();
	return blocks.map((b, i) => {
		const base = String(b._key ?? `k${i}`);
		const n = seen.get(base) ?? 0;
		seen.set(base, n + 1);
		return n === 0 ? { ...b, _key: base } : { ...b, _key: `${base}~${n}` };
	});
}

/** WordPress's fixed UTC offset (Settings → General: UTC-4, no time zone name). */
export const WP_UTC_OFFSET_HOURS = -4;
const EPISODE_TIME = { hour: 1, minute: 5, zone: "America/New_York" };

/** The WordPress local date of a UTC timestamp, "YYYY-MM-DD". */
export function wpLocalDate(iso: string): string {
	return new Date(Date.parse(iso) + WP_UTC_OFFSET_HOURS * 3600e3).toISOString().slice(0, 10);
}

/** 01:05 America/New_York on the WordPress local date of `iso`, as UTC ISO. */
export function episodeTime(iso: string | null): string | null {
	if (!iso) return iso;
	const day = wpLocalDate(iso);
	const fmt = new Intl.DateTimeFormat("en-CA", {
		timeZone: EPISODE_TIME.zone, hourCycle: "h23",
		year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
	});
	const want = `${day}, ${String(EPISODE_TIME.hour).padStart(2, "0")}:${String(EPISODE_TIME.minute).padStart(2, "0")}`;
	// New York is UTC-4 or UTC-5. 01:05 is never skipped by DST; on the
	// fall-back day it happens twice, and the first (EDT) is used.
	for (const offset of [4, 5]) {
		const t = Date.parse(`${day}T00:00:00Z`) + ((EPISODE_TIME.hour + offset) * 60 + EPISODE_TIME.minute) * 60e3;
		if (fmt.format(t) === want) return new Date(t).toISOString();
	}
	throw new Error(`no 01:05 ${EPISODE_TIME.zone} on ${day}`);
}

export function mapPost(p: RawPost, legacyPaths: Record<string, string>, now: number = Date.now(), linkStats?: LinkStats): Mapped | Skip {
	const legacyPath = Object.hasOwn(legacyPaths, p.slug) ? legacyPaths[p.slug] : undefined;
	const dropped = dropReason(legacyPath);
	if (dropped) return { slug: p.slug, title: p.title, status: p.status, reason: dropped };

	const body = parseBody(p.content);
	const status = p.status as Mapped["status"];
	if (status === "draft" && bodyTextLength(body) < MIN_DRAFT_BODY_CHARS) {
		return {
			slug: p.slug,
			title: p.title,
			status: p.status,
			reason: `draft with ${bodyTextLength(body)} characters of body text (under ${MIN_DRAFT_BODY_CHARS})`,
		};
	}
	if (!["published", "draft", "scheduled"].includes(status)) {
		return { slug: p.slug, title: p.title, status: p.status, reason: `unknown status "${p.status}"` };
	}

	const issues: string[] = [];
	// Raw HTML blocks the WordPress importer didn't convert (#161, the #110
	// rebroadcast) are converted the same way it converted every other post.
	const expanded = expandHtmlBlocks(body);
	const ep = parseEpisode(expanded.body);

	// Scheduled posts keep their schedule. One whose time has passed is
	// published at that time, as WordPress would have done (decision of
	// Dec 11): EmDash only schedules future times.
	let effStatus = status;
	let publishedAt = p.published_at;
	let scheduledAt = p.scheduled_at;
	if (status === "scheduled" && scheduledAt && Date.parse(scheduledAt) <= now) {
		effStatus = "published";
		publishedAt = scheduledAt;
		scheduledAt = null;
		issues.push(`scheduled for ${p.scheduled_at}, which has passed: published at that time`);
	}

	// Episode time: 01:05 New York time on the WordPress local date (decision
	// of Dec 11). The admin shows publishedAt in the viewer's time zone: this
	// reads as the WordPress date in Eastern, Central and Mountain time (in
	// Pacific it is 22:05 the day before). Its UTC date, which the
	// /{year}/{month}/{day}/ URL uses, is still the WordPress date.
	publishedAt = episodeTime(publishedAt);
	scheduledAt = episodeTime(scheduledAt);

	// Title and number.
	const num = NUMBERED_RE.exec(p.title);
	let kind: Mapped["info"]["kind"];
	let title = p.title.trim();
	let episodeNumber: number | undefined;
	if (REBROADCAST_RE.test(title)) kind = "rebroadcast";
	else if (BONUS_RE.test(title)) kind = "bonus";
	else if (num) {
		kind = "numbered";
		episodeNumber = Number(num[1]);
		title = title.slice(num[0].length).trim();
	} else {
		kind = "other";
		issues.push(`title has no #NNN, (Bonus) or (Rebroadcast) marker: kept as-is, no episode_number`);
	}

	// Audio.
	let audio = audioUrl(p.enclosure) ?? undefined;
	if (audio) audio = audio.replace(BLUBRRY_RE, "https://");
	else issues.push("no audio URL in the enclosure");

	// Show notes: notes before the links list, then notes after it.
	const allNotes = [...ep.notes, ...ep.notesAfterLinks];
	// The site shows sponsors itself: their old paragraphs are left out.
	const sponsorParagraphs = allNotes.filter(sponsorParagraph).map((b) => blockText(b).trim());
	const showNotes = allNotes.filter((b) => !sponsorParagraph(b));
	for (const b of showNotes.filter(likeSponsorParagraph)) issues.push(`reads like a sponsor line, but is kept: "${blockText(b).trim().slice(0, 80)}"`);
	// Inline images stay in place; transform.ts uploads them and points them at
	// the target's media (or drops one it can't find, and says so).
	const notesOut = showNotes;
	const inlineImages = showNotes.filter((b) => b._type === "image").length;
	if (ep.other.length) issues.push(`${ep.other.length} block(s) outside the show-notes column and the transcript left out`);
	if (ep.notesAfterLinks.length) issues.push(`${ep.notesAfterLinks.length} show-notes block(s) after the links list appended to show_notes`);
	if (notesOut.every((b) => b._type === "image")) issues.push("no show notes found");
	if (expanded.converted)
		issues.push(`${expanded.converted} raw HTML block(s) in the source (page-builder markup the WordPress importer didn't convert): converted with its htmlToPortableText before parsing`);

	// A photo credit placed as the last line(s) of the transcript (#159, #160)
	// is not transcript: take it out, and use it when the show notes have none.
	const transcriptBlocks = [...ep.transcript];
	const trailingCredit: PTBlock[] = [];
	while (transcriptBlocks.length && isPhotoCredit(transcriptBlocks[transcriptBlocks.length - 1])) {
		trailingCredit.unshift(transcriptBlocks.pop()!);
	}
	const creditBlocks = ep.photoCredit.length ? ep.photoCredit : trailingCredit;
	if (trailingCredit.length) {
		issues.push(
			ep.photoCredit.length
				? `photo credit at the end of the transcript removed (the show notes have one)`
				: `photo credit at the end of the transcript moved to photo_credit`,
		);
	}

	// Photo credit: the credit line(s) as Portable Text, links (and their
	// utm parameters) kept as WordPress has them.
	let photoCredit: PTBlock[] = [];
	const published = publishedAt ?? scheduledAt ?? "";
	if (published && published.slice(0, 10) < TIM_PHOTO_CREDIT_BEFORE) {
		photoCredit = [plainBlock("tim-wilson-credit", TIM_PHOTO_CREDIT)];
	} else if (creditBlocks.length) {
		photoCredit = creditBlocks.map((b) => tidy({ ...b, style: "normal" })).filter((b) => blockText(b).trim());
		if (photoCredit.length > 1) issues.push(`${photoCredit.length} photo-credit lines`);
	}

	// Transcript.
	let transcript: PTBlock[] = [];
	if (ep.transcriptTitle === null) {
		// no toggle: transcript stays empty
	} else if (ep.transcriptTitle !== "Episode Transcript") {
		issues.push(`transcript toggle titled "${ep.transcriptTitle}", not "Episode Transcript": left out`);
	} else {
		transcript = transcriptBlocks;
		if (transcript.length === 0) issues.push("transcript toggle is empty");
	}

	// SEO description.
	const seoSrc = (p.seo_description ?? "").trim();
	// Imported as-is when short enough; never truncated.
	const seoDescription = seoSrc && seoSrc.length <= SEO_DESCRIPTION_MAX ? seoSrc : null;

	// Featured image: the source reference; transform.ts uploads it and sets featured_image.
	let featuredImageSrc: string | null = null;
	if (p.featured_image) {
		try {
			featuredImageSrc = JSON.parse(p.featured_image)?.src ?? null;
		} catch {
			issues.push("featured_image is not valid JSON");
		}
	}

	if (!legacyPath && effStatus === "published") issues.push("published but not in the sitemap: no legacy_path");

	const { topics, unmappedTags } = episodeTopics(JSON.parse(p.tags ?? "[]"), legacyPath);
	if (unmappedTags.length) issues.push(`WordPress tag(s) not in data/topics.json, no topic from them: ${unmappedTags.join(", ")}`);
	if (!topics.length) issues.push("no topics");

	const data: EpisodeData = {
		title,
		...(legacyPath ? { legacy_path: legacyPath } : {}),
		...(episodeNumber !== undefined ? { episode_number: episodeNumber } : {}),
		...(audio ? { audio_url: audio } : {}),
		...(notesOut.length ? { show_notes: withUniqueKeys(notesOut) } : {}),
		...(photoCredit.length ? { photo_credit: withUniqueKeys(photoCredit) } : {}),
		...(transcript.length ? { transcript: withUniqueKeys(transcript) } : {}),
		transcript_source: transcript.length ? "legacy_machine" : "none",
	};

	return {
		slug: p.slug,
		status: effStatus,
		publishedAt,
		scheduledAt,
		data,
		seoDescription,
		topics,
		info: {
			kind,
			featuredImageSrc,
			inlineImages,
			linksCount: ep.links.filter((b) => b._type === "block" && b.listItem).length,
			links: linkRecords(ep.links, linkStats),
			sponsorParagraphs,
			seoDescriptionSource: seoSrc,
			issues,
		},
	};
}

export const isSkip = (m: Mapped | Skip): m is Skip => "reason" in m;
