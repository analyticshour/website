// Guests (#50): the `guests` taxonomy on episodes. /episodes/?guest=<slug>
// lists a guest's episodes; several ?guest= show episodes with any of them.
// No imports: the tests load this file without Astro.

export type GuestTerm = { slug: string; label: string };

/** The part of a name to sort on: its last word ("Dr. Rebecca Goldin" → "Goldin"). */
const sortKey = (label: string): string => label.trim().split(/\s+/).at(-1)!.toLocaleLowerCase("en");

/** Guests in last-name order, then by full name. */
export function sortGuests<T extends GuestTerm>(guests: T[]): T[] {
	return [...guests].sort((a, b) => sortKey(a.label).localeCompare(sortKey(b.label), "en") || a.label.localeCompare(b.label, "en"));
}

/**
 * The guests a request asks for, as known terms, in the order asked and without
 * repeats. `unknown` is true when a ?guest= names no guest (renamed, mistyped).
 */
export function askedGuests<T extends GuestTerm>(params: URLSearchParams, known: T[]): { guests: T[]; unknown: boolean } {
	const bySlug = new Map(known.map((g) => [g.slug, g]));
	const guests: T[] = [];
	let unknown = false;
	for (const slug of params.getAll("guest")) {
		const g = bySlug.get(slug);
		if (!g) unknown = true;
		else if (!guests.includes(g)) guests.push(g);
	}
	return { guests, unknown };
}

/** "Jane Doe", "Jane Doe or John Roe", "A, B or C". */
export function namesOr(labels: string[]): string {
	if (labels.length <= 1) return labels[0] ?? "";
	return `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
}

/** For comparing names: no accents or periods ("J.D." is "JD"), one kind of apostrophe, single spaces, lowercase. */
const plain = (s: string): string =>
	s
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/\./g, "")
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/\s+/g, " ")
		.trim()
		.toLocaleLowerCase("en");

/**
 * Whether every guest's full name is already in the episode's title (titles stay
 * as they are, Tim, Dec 20): then the page leaves out its "With …" line.
 */
export function guestsInTitle(title: string, labels: string[]): boolean {
	const t = plain(title);
	return labels.length > 0 && labels.every((l) => t.includes(plain(l)));
}
