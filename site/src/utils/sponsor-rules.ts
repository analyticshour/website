// Which sponsors to show, and in what order. No imports: test/sponsors.test.ts
// loads this file without Astro. sponsors.ts reads the collections.

/** The fields of a `sponsors` entry that the site uses. */
export type Sponsor = {
	id: string;
	name: string;
	logo?: { id?: string; src?: string } | null;
	/** A navy box behind the logo, for one too light for the usual box. */
	dark_box?: boolean | null;
	default_url?: string | null;
	start_date?: string | Date | null;
	end_date?: string | Date | null;
};

/** The calendar day of a moment, "2026-12-22", in a time zone. */
export const dayIn = (moment: string | Date, timeZone: string) =>
	new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(moment));

/**
 * Whether a sponsor's dates cover a day. First and last day both count. EmDash
 * has no date-only field, so the time an editor leaves in one is ignored; the
 * day is read in the site's time zone, as the admin shows it.
 */
export function covers(s: Sponsor, day: string, timeZone: string): boolean {
	if (!s.start_date || dayIn(s.start_date, timeZone) > day) return false;
	return !s.end_date || dayIn(s.end_date, timeZone) >= day;
}

/**
 * Longest-running sponsor first (then by name), moved round by `turn` places.
 * No randomness: the same page always comes out the same.
 */
export function inTurn<T extends Sponsor>(sponsors: T[], turn: number): T[] {
	const list = [...sponsors].sort((a, b) => new Date(a.start_date ?? 0).getTime() - new Date(b.start_date ?? 0).getTime() || a.name.localeCompare(b.name, "en"));
	if (!list.length) return list;
	const first = ((turn % list.length) + list.length) % list.length;
	return [...list.slice(first), ...list.slice(0, first)];
}

/** The sponsors of an episode published at `moment`, in order. Not published: none. */
export function sponsorsAt<T extends Sponsor>(all: T[], moment: string | Date | null | undefined, timeZone: string, turn: number): T[] {
	if (!moment) return [];
	const day = dayIn(moment, timeZone);
	return inTurn(all.filter((s) => covers(s, day, timeZone)), turn);
}

/**
 * An episode's turn. With two sponsors, odd episodes start with the one who
 * has been with the show longest and even ones with the other, as the audio
 * reads do (Ask-Y first in #313, Stape first in #312). No number: turn 0.
 */
export const episodeTurn = (episodeNumber: number | null | undefined) => (typeof episodeNumber === "number" ? Math.trunc(episodeNumber) - 1 : 0);

/** The home page's turn: one step a day. */
export const dayTurn = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
