// The Last Calls catalog (#17): every link given as a Last Call, for /last-calls/.
//
// One query reads them all (about 1,300 rows, some 100 more a year), and the
// filters run on the result: the Kind and person lists come from the same rows,
// and the search can ignore accents, which SQLite can't.
//
// Imports nothing that needs Astro, so the tests load this file in plain Node.
import type { EpisodeData, LinkData } from "./episodes.ts";
import { publicYetSql } from "./public-yet.ts";
import { episodeNumber, SMALL_WORDS, words, type Query } from "./search.ts";

export const LAST_CALLS_PER_PAGE = 50;

/** Seconds in "0:47:12", for ordering; a missing or unreadable time sorts last. */
export function seconds(timestamp: string | null | undefined): number {
	const parts = (timestamp ?? "").split(":").map(Number);
	return timestamp && parts.every(Number.isFinite) ? parts.reduce((s, n) => s * 60 + n, 0) : Number.MAX_SAFE_INTEGER;
}

type Row = {
	id: string;
	label: string;
	url: string | null;
	kind: string | null;
	position: number | null;
	last_status: string | null;
	archive_url: string | null;
	giver_name: string | null;
	giver_role: string | null;
	timestamp: string | null;
	episode_id: string;
	slug: string | null;
	title: string;
	episode_number: number | null;
	legacy_path: string | null;
	published_at: string;
};

export type LastCallLink = {
	id: string;
	link: LinkData;
	giver: string;
	role: string | null;
	episode: EpisodeData;
	/** The episode's date as the site shows it, YYYY-MM-DD (UTC: utils/episodes.ts, formatEpisodeDate). */
	day: string;
};

const relation = (slug: string) => `(SELECT id FROM _emdash_relations WHERE slug = '${slug}')`;

/**
 * Every Last Call link of the public episodes (public-yet.ts), newest episode
 * first, then in the order given. The same links the episode pages show in
 * their Last Calls box (episodeLinks), but for those with no address, which are
 * left out: the link's own Episode and its Last Call's must be the same one.
 *
 * In a reference, the link (or Last Call) is the relation's parent and what it
 * points at the child. The CROSS JOINs keep SQLite to this order, starting from
 * the links that have a Last Call: about 10,000 rows read, not every link's.
 */
export async function lastCallLinks(query: Query): Promise<LastCallLink[]> {
	const rows = await query<Row>(
		`SELECT l.id, l.label, l.url, l.kind, l.position, l.last_status, l.archive_url,
			c.giver_name, c.giver_role, c.timestamp,
			e.id AS episode_id, e.slug, e.title, e.episode_number, e.legacy_path, e.published_at
		FROM _emdash_content_references given
			CROSS JOIN ec_links l ON l.translation_group = given.parent_group
			CROSS JOIN ec_last_calls c ON c.translation_group = given.child_group
			CROSS JOIN _emdash_content_references le ON le.relation_id = ${relation("links_episode")} AND le.parent_group = l.translation_group
			CROSS JOIN _emdash_content_references ce ON ce.relation_id = ${relation("last_calls_episode")} AND ce.parent_group = c.translation_group AND ce.child_group = le.child_group
			CROSS JOIN ec_episodes e ON e.translation_group = le.child_group
		WHERE given.relation_id = ${relation("links_last_call")}
			AND l.status = 'published' AND l.deleted_at IS NULL AND l.label <> '' AND l.url <> ''
			AND c.status = 'published' AND c.deleted_at IS NULL
			AND ${publicYetSql("e")}`,
	);
	const last = Number.MAX_SAFE_INTEGER;
	rows.sort(
		(a, b) =>
			b.published_at.localeCompare(a.published_at) ||
			a.episode_id.localeCompare(b.episode_id) ||
			seconds(a.timestamp) - seconds(b.timestamp) ||
			(a.giver_name ?? "").localeCompare(b.giver_name ?? "") ||
			(a.position ?? last) - (b.position ?? last) ||
			a.id.localeCompare(b.id),
	);
	return rows.map((r) => {
		const publishedAt = new Date(r.published_at);
		return {
			id: r.id,
			link: { label: r.label, url: r.url ?? undefined, kind: r.kind ?? undefined, last_status: r.last_status ?? undefined, archive_url: r.archive_url ?? undefined },
			giver: r.giver_name?.trim() ?? "",
			role: r.giver_role,
			episode: { id: r.episode_id, slug: r.slug, title: r.title, episode_number: r.episode_number, legacy_path: r.legacy_path, publishedAt },
			day: publishedAt.toISOString().slice(0, 10),
		};
	});
}

/**
 * lastCallLinks, read at most once a minute by each running copy of the site:
 * every view needs all of them, and the database counts the rows read. So a
 * change in the admin, or a new episode, can take a minute to show here.
 */
let recent: { at: number; links: LastCallLink[] } | null = null;
export async function recentLastCallLinks(query: Query, now = Date.now()): Promise<LastCallLink[]> {
	if (!recent || now - recent.at >= 60_000) recent = { at: now, links: await lastCallLinks(query) };
	return recent.links;
}

const byLastName = (a: string, b: string) =>
	a.split(/\s+/).at(-1)!.localeCompare(b.split(/\s+/).at(-1)!, "en") || a.localeCompare(b, "en");

/** What the filters offer: only Kinds and people that some Last Call has. */
export function lastCallOptions(all: LastCallLink[]): { kinds: string[]; hosts: string[]; guests: string[] } {
	const kinds = new Set<string>();
	const people = new Map<string, boolean>();
	for (const { link, giver, role } of all) {
		if (link.kind) kinds.add(link.kind);
		// Someone who was a host on any episode is listed with the hosts (Tim was #258's guest).
		if (giver) people.set(giver, people.get(giver) || role === "host");
	}
	const names = (host: boolean) => [...people].filter(([, isHost]) => isHost === host).map(([name]) => name).sort(byLastName);
	return { kinds: [...kinds].sort((a, b) => Number(a === "Other") - Number(b === "Other") || a.localeCompare(b, "en")), hosts: names(true), guests: names(false) };
}

export type LastCallFilters = { q: string; kind: string; person: string; from: string; to: string };

/** "2024-02-29" if it is a real date, else "". */
function day(value: string): string {
	const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
	return d && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value) ? value : "";
}

/**
 * The filters an address asks for. A Kind or person nobody has, or a date that
 * isn't one, is dropped; dates the wrong way round are swapped.
 */
export function lastCallFilters(params: URLSearchParams, options: ReturnType<typeof lastCallOptions>): LastCallFilters {
	const get = (name: string) => (params.get(name) ?? "").trim();
	const known = (value: string, list: string[]) => list.find((x) => x.toLowerCase() === value.toLowerCase()) ?? "";
	let [from, to] = [day(get("from")), day(get("to"))];
	if (from && to && from > to) [from, to] = [to, from];
	return { q: get("q").slice(0, 200), kind: known(get("kind"), options.kinds), person: known(get("person"), [...options.hosts, ...options.guests]), from, to };
}

/** The page's address with these filters; only those set, so it is short enough to share. */
export function lastCallsUrl(filters: LastCallFilters, page = 1): string {
	const q = new URLSearchParams();
	for (const name of ["q", "kind", "person", "from", "to"] as const) if (filters[name]) q.set(name, filters[name]);
	if (page > 1) q.set("page", String(page));
	return q.size ? `/last-calls/?${q}` : "/last-calls/";
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");
/** Letters and digits only, one space between words and at both ends. */
const plain = (text: string) => ` ${(fold(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;

/**
 * The Last Calls that match every filter. Each word searched for must start a
 * word of the link's title or Kind, its giver's name or the episode's number and
 * title; one of up to three letters must be the whole word ("AI" isn't "air").
 * "Episode 300" finds that episode's too, as in the site's search.
 */
export function filterLastCalls(all: LastCallLink[], f: LastCallFilters): LastCallLink[] {
	const asked = words(fold(f.q));
	const main = asked.filter((w) => !SMALL_WORDS.has(w));
	const terms = (main.length ? main : asked).map((w) => (w.length <= 3 ? ` ${w} ` : ` ${w}`));
	const number = episodeNumber(f.q);
	// Only punctuation: nothing to look for, so nothing is found.
	if (f.q && !terms.length) return [];
	return all.filter((x) => {
		if (f.kind && x.link.kind !== f.kind) return false;
		if (f.person && x.giver !== f.person) return false;
		if ((f.from && x.day < f.from) || (f.to && x.day > f.to)) return false;
		if (!terms.length || (number !== null && x.episode.episode_number === number)) return true;
		const text = plain(`${x.link.label} ${x.link.kind ?? ""} ${x.giver} ${x.episode.episode_number ?? ""} ${x.episode.title}`);
		return terms.every((t) => text.includes(t));
	});
}
