import { extractPlainText, getEmDashCollection, getEmDashEntry, getEmDashReferences, type PortableTextBlock } from "emdash";
import { EPISODE_HOSTS } from "./episode-hosts";
import { parseEpisodePath, showsAtPath } from "./episode-path";
import { seconds } from "./last-calls";
import { isPublicYet, publicYetFilter } from "./public-yet";
import { rebroadcastOf } from "./search";

export { episodeUrl } from "./episode-path";

/** Fields the episode pages read. */
export type EpisodeData = {
	id: string;
	slug: string | null;
	status?: string | null;
	title: string;
	episode_number?: number | null;
	legacy_path?: string | null;
	publishedAt?: Date | null;
	/** Set while an episode is scheduled in the admin; it has no publishedAt until the cron publishes it. */
	scheduledAt?: Date | null;
	audio_url?: string | null;
	show_notes?: PortableTextBlock[] | null;
	featured_image?: { id?: string; src?: string; alt?: string } | null;
	photo_credit?: PortableTextBlock[] | null;
	transcript?: PortableTextBlock[] | null;
	seo?: { description?: string | null } | null;
};

type Episode = NonNullable<Awaited<ReturnType<typeof getEmDashEntry<"episodes">>>["entry"]>;

/** "#308: Title" for numbered episodes; bonus and rebroadcast titles as they are. */
export function episodeTitle(ep: EpisodeData): string {
	return typeof ep.episode_number === "number" ? `#${ep.episode_number}: ${ep.title}` : ep.title;
}

/**
 * Episode dates, in UTC: episodes are stored at 01:05 New York time on their
 * air date, so the UTC date is the air date (and the URL's date).
 */
export function formatEpisodeDate(d: Date | null | undefined, month: "long" | "short" = "long"): string | null {
	if (!d) return null;
	return d.toLocaleDateString("en-US", { year: "numeric", month, day: "numeric", timeZone: "UTC" });
}

/** The SEO description if set, else the start of the show notes. Never the site tagline. */
export function episodeDescription(ep: EpisodeData): string | null {
	const seo = ep.seo?.description?.trim();
	return seo || showNotesSnippet(ep);
}

/** Plain-text show notes, cut at a word boundary to about `max` characters. */
export const showNotesSnippet = (ep: EpisodeData, max = 155) => snippet(ep.show_notes, max);

/** The start of a text as plain text, cut at a word boundary to about `max` characters. */
export function snippet(blocks: PortableTextBlock[] | null | undefined, max = 155): string | null {
	const text = extractPlainText(blocks ?? []).replace(/\s+/g, " ").trim();
	if (!text) return null;
	if (text.length <= max) return text;
	const cut = text.slice(0, max + 1);
	const space = cut.lastIndexOf(" ");
	return `${(space > max * 0.6 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s.,;:!?—–-]+$/, "")}…`;
}

/** Matches no episode: EmDash ignores an empty list instead of finding nothing. */
const NONE = ["-"];

/**
 * Public episodes (public-yet.ts), newest first; with `topic` (a slug), only
 * those on that topic; with `guests` (slugs), only those with any of them
 * (EmDash matches a list of terms as "any of"); with `hosts`, the same for hosts;
 * with `among` (translation_groups, from episodesWithAllHosts), only those.
 */
export async function publicEpisodes({ topic, guests, hosts, among, ...options }: { limit: number; cursor?: string; topic?: string; guests?: string[]; hosts?: string[]; among?: string[] }) {
	const { status, where } = publicYetFilter();
	return getEmDashCollection("episodes", {
		status,
		where: { ...where, ...(topic ? { topics: topic } : {}), ...(guests?.length ? { guests } : {}), ...(hosts?.length ? { [EPISODE_HOSTS]: hosts } : {}), ...(among ? { translation_group: among.length ? among : NONE } : {}) },
		orderBy: { published_at: "desc" },
		...options,
	});
}

/**
 * One episode by id or slug, with what collection queries leave out (SEO).
 * Nothing unless it is public, except to an editor previewing it.
 */
export async function getEpisode(idOrSlug: string): Promise<{ entry: Episode | null; cacheHint?: unknown; isPreview?: boolean }> {
	const { entry, error, isPreview, cacheHint } = await getEmDashEntry("episodes", idOrSlug);
	if (error) throw error;
	if (!entry || !(isPreview || isPublicYet(entry.data as unknown as EpisodeData))) return { entry: null };
	return { entry, cacheHint, isPreview };
}

/**
 * The public episode a rebroadcast aired first, found by the number in its
 * title ("#110 (Rebroadcast): …"), with the cache tags of what was read.
 * Nothing for an episode that isn't a rebroadcast, or whose original isn't
 * public (public-yet.ts).
 */
export async function rebroadcastOriginal(ep: EpisodeData): Promise<{ original: EpisodeData | null; tags: string[] }> {
	if (typeof ep.episode_number === "number") return { original: null, tags: [] };
	const number = rebroadcastOf(ep.title);
	if (number === null) return { original: null, tags: [] };
	const { status, where } = publicYetFilter();
	// The filter takes strings; SQLite compares it with the number column as a number.
	const { entries, error, cacheHint } = await getEmDashCollection("episodes", { status, where: { ...where, episode_number: String(number) }, limit: 1 });
	if (error) throw error;
	const found = entries[0]?.data as unknown as EpisodeData | undefined;
	const original = found?.episode_number === number ? found : null;
	return { original, tags: [...(cacheHint?.tags ?? [])] };
}

/**
 * Find the episode for a request path like "/2021/03/08/slug/"
 * (episode-path.ts):
 * 1. An episode whose legacy_path is this path (trailing slash optional).
 * 2. Otherwise the episode with this slug, if it belongs at this address: a
 *    public one without a legacy_path whose published date (UTC) gives this
 *    path, as the urlPattern "/{year}/{month}/{day}/{slug}/"; or, to an editor
 *    previewing it, any episode with this slug, whatever the date segments.
 * Anything else is not an episode URL. `isPreview`: what is found may not be
 * public (getEpisode), so the page is not to be cached or indexed.
 */
export async function findEpisodeByPath(pathname: string): Promise<{ entry: Episode | null; cacheHint?: unknown; isPreview?: boolean }> {
	const path = parseEpisodePath(pathname);
	if (!path) return { entry: null };

	if (path.dated) {
		const byLegacy = await getEmDashCollection("episodes", { where: { legacy_path: path.dated }, limit: 2 });
		if (byLegacy.error) throw byLegacy.error;
		if (byLegacy.entries.length > 1) throw new Error(`more than one episode has legacy_path ${path.dated}`);
		const match = byLegacy.entries[0];
		if (match) return getEpisode(match.id);
	}

	const found = await getEpisode(path.slug);
	if (!found.entry || !showsAtPath(path, found.entry.data as unknown as EpisodeData, !!found.isPreview)) return { entry: null };
	return found;
}

export type LinkData = {
	label?: string;
	url?: string;
	kind?: string;
	position?: number;
	/** live, redirected, dead, hijacked, … (set by the link check). */
	last_status?: string;
	/** An Internet Archive copy, when the check found one. */
	archive_url?: string;
};

/**
 * Where a link should point. A dead link, or one whose domain now serves
 * something else ("hijacked"), goes to its archived copy when there is one,
 * otherwise nowhere (the label shows as plain text). The stored url is kept.
 */
export function linkTarget(l: LinkData): { href: string | null; archived: boolean } {
	if (l.last_status === "dead" || l.last_status === "hijacked")
		return { href: l.archive_url || null, archived: !!l.archive_url };
	return { href: l.url || null, archived: false };
}

export type LastCallData = {
	giver_role?: string;
	giver_name?: string;
	timestamp?: string;
};
/** What one person gave as their Last Call(s). */
export type LastCallGroup = { name: string; role?: string; links: LinkData[] };

/**
 * Every entry a reference field selects, all pages, plus the cache tags of
 * what was read. A reference can't be queried from its target, so an episode
 * reads its links and Last Calls, and a Last Call its links, through the
 * fields that view the other end of the relation (`links`, `last_calls`).
 */
export async function allReferences<D>(collection: string, id: string, field: string): Promise<{ entries: { id: string; data: D & { id: string } }[]; tags: string[] }> {
	const entries: { id: string; data: D & { id: string } }[] = [];
	const tags: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await getEmDashReferences<D>(collection, id, field, { limit: 100, cursor });
		if (page.error) throw page.error;
		entries.push(...(page.entries as unknown as { id: string; data: D & { id: string } }[]));
		tags.push(...(page.cacheHint?.tags ?? []));
		cursor = page.nextCursor;
	} while (cursor);
	return { entries, tags };
}

/**
 * The episode's links, split the way the page shows them: those given as Last
 * Calls, grouped by person in the order they spoke, and the others. Each list
 * is in position order. A Last Call with no link isn't shown.
 */
export async function episodeLinks(episodeId: string): Promise<{ lastCalls: LastCallGroup[]; mentioned: LinkData[]; tags: string[] }> {
	const [all, calls] = await Promise.all([allReferences<LinkData>("episodes", episodeId, "links"), allReferences<LastCallData>("episodes", episodeId, "last_calls")]);
	const tags = [...all.tags, ...calls.tags];
	const links = all.entries.filter((e) => e.data.label);
	links.sort((a, b) => (a.data.position ?? Number.MAX_SAFE_INTEGER) - (b.data.position ?? Number.MAX_SAFE_INTEGER));

	const given = await Promise.all(calls.entries.map(async (c) => ({ call: c.data, page: await allReferences<LinkData>("last_calls", c.data.id, "links") })));
	given.sort((a, b) => seconds(a.call.timestamp) - seconds(b.call.timestamp));

	const groups = new Map<string, LastCallGroup>();
	const inLastCall = new Set<string>();
	for (const { call, page } of given) {
		tags.push(...page.tags);
		const ids = new Set(page.entries.map((e) => e.data.id));
		const own = links.filter((l) => ids.has(l.data.id));
		if (!own.length) continue;
		for (const l of own) inLastCall.add(l.data.id);
		const name = call.giver_name ?? "";
		const group = groups.get(name) ?? { name, role: call.giver_role, links: [] };
		group.links.push(...own.map((l) => l.data));
		groups.set(name, group);
	}
	return { lastCalls: [...groups.values()], mentioned: links.filter((l) => !inLastCall.has(l.data.id)).map((l) => l.data), tags };
}
