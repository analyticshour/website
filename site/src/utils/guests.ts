// Guests (#50): the `guests` taxonomy on episodes. /episodes/?guest=<slug>
// lists a guest's episodes; the picker there offers one at a time, but an address
// with several ?guest= shows episodes with any of them.
// No imports: the tests load this file without Astro, and the picker in the browser.

export type GuestTerm = { slug: string; label: string };

/** The part of a name to sort on: its last word ("Dr. Rebecca Goldin" → "Goldin"). */
const sortKey = (label: string): string => label.trim().split(/\s+/).at(-1)!.toLocaleLowerCase("en");

/** Guests in last-name order, then by full name. */
export function sortGuests<T extends GuestTerm>(guests: T[]): T[] {
	return [...guests].sort((a, b) => sortKey(a.label).localeCompare(sortKey(b.label), "en") || a.label.localeCompare(b.label, "en"));
}

/**
 * The people a request asks for (?guest=, or ?host=: episode-hosts.ts), as known
 * terms, in the order asked and without repeats. `unknown` is true when one names
 * nobody (renamed, mistyped).
 */
export function askedTerms<T extends GuestTerm>(params: URLSearchParams, name: "guest" | "host", known: T[]): { terms: T[]; unknown: boolean } {
	const bySlug = new Map(known.map((t) => [t.slug, t]));
	const terms: T[] = [];
	let unknown = false;
	for (const slug of params.getAll(name)) {
		const t = bySlug.get(slug);
		if (!t) unknown = true;
		else if (!terms.includes(t)) terms.push(t);
	}
	return { terms, unknown };
}

/** "Jane Doe", "Jane Doe or John Roe", "A, B or C". */
export function namesOr(labels: string[]): string {
	if (labels.length <= 1) return labels[0] ?? "";
	return `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
}

/** Whether a name has each word typed at the start of one of its words, accents and case aside. */
export function nameMatches(name: string, typed: string): boolean {
	const words = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[\s'’.-]+/).filter(Boolean);
	const has = words(name);
	return words(typed).every((t) => has.some((w) => w.startsWith(t)));
}
