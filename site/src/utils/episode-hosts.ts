// Which hosts are on an episode (#93): the `episode_hosts` taxonomy on episodes.
// /episodes/?host=<slug> lists a host's episodes; several ?host= show episodes
// with any of them, or, with &match=all, those with all of them (others may be
// on too). A former host stays in the taxonomy, so their episodes can be found.
// Imports nothing that needs Astro: the tests load this file in plain Node.
import { askedTerms, namesOr, type GuestTerm } from "./guests.ts";
import type { Query } from "./search.ts";

export const EPISODE_HOSTS = "episode_hosts";

/**
 * The hosts a request asks for, and whether an episode must have all of them.
 * `tidy` is false when the address says more than it needs to, or names nobody:
 * an unknown host, or a `match` that changes nothing (the form always sends one).
 */
export function askedHosts<T extends GuestTerm>(params: URLSearchParams, known: T[]): { hosts: T[]; all: boolean; tidy: boolean } {
	const { terms: hosts, unknown } = askedTerms(params, "host", known);
	const match = params.get("match");
	const all = match === "all" && hosts.length > 1;
	return { hosts, all, tidy: !unknown && (match === null || all) };
}

/**
 * The hosts with the former ones last, in the order given otherwise. Former: not
 * among the active entries in the admin's Hosts, by slug or name.
 */
export function currentHostsFirst<T extends GuestTerm>(terms: T[], active: { slug?: string | null; name: string }[]): (T & { former: boolean })[] {
	const is = new Set(active.flatMap((h) => [h.slug, h.name]));
	const marked = terms.map((t) => ({ ...t, former: !is.has(t.slug) && !is.has(t.label) }));
	return [...marked.filter((t) => !t.former), ...marked.filter((t) => t.former)];
}

/** "A and B", "A, B and C"; with `all` false, "A or B". */
export function hostNames(labels: string[], all: boolean): string {
	if (!all || labels.length <= 1) return namesOr(labels);
	return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

/**
 * The episodes that have every one of these hosts, public or not, as the ids
 * EmDash files terms under (translation_group). EmDash's own filter can only
 * match any of a taxonomy's terms.
 */
export async function episodesWithAllHosts(query: Query, slugs: string[]): Promise<string[]> {
	const rows = await query<{ id: string }>(
		`SELECT ct.entry_id AS id
		FROM taxonomies t JOIN content_taxonomies ct ON ct.taxonomy_id = t.translation_group AND ct.collection = 'episodes'
		WHERE t.name = '${EPISODE_HOSTS}' AND t.slug IN (${slugs.map(() => "?").join(", ")})
		GROUP BY ct.entry_id HAVING COUNT(DISTINCT t.slug) = ?`,
		[...slugs, slugs.length],
	);
	return rows.map((r) => r.id);
}
