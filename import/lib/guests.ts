// Guests (#50): the WordPress "guests" taxonomy, as the staged raw import holds
// it, corrected by data/guests.json, becomes the `guests` taxonomy on episodes.
// No imports beyond node: the tests load this file on its own.

import { readFileSync } from "node:fs";

export type Guest = { slug: string; label: string };
export type Host = { slug: string; names: string[]; why?: string };
type Corrections = {
	skip: Record<string, string>;
	rename: Record<string, Guest & { why?: string }>;
	split: Record<string, Guest[]>;
	/** Hosts on every appearance (Tim, Dec 20): never guests. */
	hosts: Host[];
};

/** One WordPress guest assignment: the post's slug and the term. */
export type RawGuestRow = { post: string; slug: string; label: string };

/** The raw import's guest assignments, posts not deleted (stage.ts keeps WordPress's terms as they were). */
export const GUESTS_QUERY = `SELECT p.slug AS post, t.slug AS slug, t.label AS label
	FROM content_taxonomies c JOIN taxonomies t ON t.id = c.taxonomy_id JOIN ec_posts p ON p.id = c.entry_id
	WHERE c.collection = 'posts' AND t.name = 'guests' AND p.deleted_at IS NULL
	ORDER BY p.slug, t.slug`;

export const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function loadCorrections(path = new URL("../data/guests.json", import.meta.url)): Corrections {
	const c = JSON.parse(readFileSync(path, "utf8")) as Corrections;
	for (const g of [...Object.values(c.rename), ...Object.values(c.split).flat()]) {
		if (!SLUG_RE.test(g.slug) || !g.label?.trim()) throw new Error(`data/guests.json: bad guest ${JSON.stringify(g)}`);
	}
	for (const h of c.hosts ?? []) if (!SLUG_RE.test(h.slug) || !h.names?.length) throw new Error(`data/guests.json: bad host ${JSON.stringify(h)}`);
	c.hosts ??= [];
	return c;
}

/** Whether a Last Call giver's name is one of these hosts' (case and spacing don't matter). */
export function isHostName(name: string, hosts: Host[]): boolean {
	const n = name.trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
	return hosts.some((h) => h.names.some((x) => x.toLocaleLowerCase("en") === n));
}

/**
 * Each post's guests, corrected, in name order; and every guest used, by slug.
 * A WordPress term with no post is never returned, so it makes no term here.
 */
export function guestsByPost(rows: RawGuestRow[], c: Corrections): { byPost: Map<string, Guest[]>; guests: Map<string, Guest>; skipped: RawGuestRow[]; hostsLeftOut: number } {
	const hostSlugs = new Set(c.hosts.map((h) => h.slug));
	let hostsLeftOut = 0;
	const byPost = new Map<string, Guest[]>();
	const guests = new Map<string, Guest>();
	const skipped: RawGuestRow[] = [];
	for (const r of rows) {
		if (Object.hasOwn(c.skip, r.slug)) {
			skipped.push(r);
			continue;
		}
		const out: Guest[] = Object.hasOwn(c.split, r.slug)
			? c.split[r.slug]
			: Object.hasOwn(c.rename, r.slug)
				? [{ slug: c.rename[r.slug].slug, label: c.rename[r.slug].label }]
				: [{ slug: r.slug, label: r.label.trim() }];
		for (const g of out) {
			if (hostSlugs.has(g.slug)) {
				hostsLeftOut++;
				continue;
			}
			if (!SLUG_RE.test(g.slug)) throw new Error(`guest slug "${g.slug}" (post ${r.post}) is not a plain slug`);
			const seen = guests.get(g.slug);
			if (seen && seen.label !== g.label) throw new Error(`guest ${g.slug} is called both "${seen.label}" and "${g.label}"`);
			guests.set(g.slug, { slug: g.slug, label: g.label });
			const list = byPost.get(r.post) ?? [];
			if (!list.some((x) => x.slug === g.slug)) list.push({ slug: g.slug, label: g.label });
			byPost.set(r.post, list);
		}
	}
	for (const list of byPost.values()) list.sort(byName);
	return { byPost, guests, skipped, hostsLeftOut };
}

/** The part of a name to sort on: its last word ("Dr. Rebecca Goldin" → "Goldin"). */
export const sortKey = (label: string): string => label.trim().split(/\s+/).at(-1)!.toLocaleLowerCase("en");

/** Guests in last-name order, then by full name. */
export const byName = (a: { label: string }, b: { label: string }): number =>
	sortKey(a.label).localeCompare(sortKey(b.label), "en") || a.label.localeCompare(b.label, "en");
