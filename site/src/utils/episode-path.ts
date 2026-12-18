// Which episode a dated address (/YYYY/MM/DD/slug/) shows, and the date its
// page shows. No imports but types: the tests load this file without Astro.
import type { EpisodeData } from "./episodes";

const FOUR_SEGMENTS_RE = /^\/([^/]+)\/([^/]+)\/([^/]+)\/([^/]+)\/?$/;
const DIGIT_DATE_RE = /^\d{4}\/\d{2}\/\d{2}$/;
const pad2 = (n: number) => String(n).padStart(2, "0");

/** "/2026/12/08/slug/" from the published date, in UTC, as the collection's urlPattern does. */
function datedPath(slug: string, publishedAt: Date): string {
	const d = publishedAt;
	return `/${d.getUTCFullYear()}/${pad2(d.getUTCMonth() + 1)}/${pad2(d.getUTCDate())}/${slug}/`;
}

/**
 * The episode's URL. Episodes moved from WordPress keep their old path
 * (legacy_path, from the old sitemap); only episodes without one get a path
 * from their published date. Old URLs are never derived from the date.
 */
export function episodeUrl(ep: EpisodeData): string | null {
	if (ep.legacy_path) return ep.legacy_path;
	if (ep.slug && ep.publishedAt) return datedPath(ep.slug, ep.publishedAt);
	return null;
}

/** A four-segment address, split. */
export type EpisodePath = {
	/** "/2021/03/08/slug/" when the date segments are digits; otherwise null. */
	dated: string | null;
	/** The last segment, decoded. */
	slug: string;
};

/**
 * "/2021/03/08/slug/" (trailing slash optional) split into its date and slug.
 * The date segments may be anything: the admin's Preview link arrives as
 * "/%7Byear%7D/%7Bmonth%7D/%7Bday%7D/slug" (EmDash 1.7.1 fills the urlPattern
 * without a date). Null for any other address.
 */
export function parseEpisodePath(pathname: string): EpisodePath | null {
	const m = FOUR_SEGMENTS_RE.exec(pathname);
	if (!m) return null;
	let slug: string;
	try {
		slug = decodeURIComponent(m[4]);
	} catch {
		return null;
	}
	const date = `${m[1]}/${m[2]}/${m[3]}`;
	return { dated: DIGIT_DATE_RE.test(date) ? `/${date}/${m[4]}/` : null, slug };
}

/**
 * Whether an episode found by the address's slug (getEpisode) is the one this
 * address shows. Episodes found by their legacy_path don't come here.
 * - On a preview (an editor's preview link, or EmDash's edit mode): yes,
 *   whatever the date segments say, for new and imported episodes alike. A
 *   draft or scheduled episode has no publish date to check them against.
 * - Otherwise: only an episode without a legacy_path, whose slug and publish
 *   date give exactly this address.
 */
export function showsAtPath(path: EpisodePath, ep: EpisodeData, isPreview: boolean): boolean {
	if (isPreview) return path.slug === ep.slug || path.slug === ep.id;
	return !ep.legacy_path && !!path.dated && episodeUrl(ep) === path.dated;
}

/**
 * The date an episode page shows: its publish date. On a preview of an
 * episode that isn't out yet, the date it is due ("Scheduled for …"): the
 * future publish date, or, for one scheduled in the admin (no publish date
 * until the cron publishes it), the time it is scheduled for. The sponsors
 * go by this date too, so a preview shows those that will go live.
 */
export function shownDate(ep: EpisodeData, isPreview: boolean, now = new Date()): { date: Date | null; scheduled: boolean } {
	if (ep.publishedAt) return { date: ep.publishedAt, scheduled: isPreview && ep.publishedAt.getTime() > now.getTime() };
	if (isPreview && ep.scheduledAt) return { date: ep.scheduledAt, scheduled: true };
	return { date: null, scheduled: false };
}
