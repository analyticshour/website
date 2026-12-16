// The show's sponsors, from the `sponsors` and `sponsor_links` collections
// (edited in the admin: docs/production.md, "Sponsors").
import { getEmDashCollection } from "emdash";
import { allReferences, type EpisodeData } from "./episodes";
import { covers, dayIn, dayTurn, episodeTurn, inTurn, type Sponsor } from "./sponsor-rules";

/** A sponsor as a page shows it: its logo (or name), and where that points. */
export type ShownSponsor = { name: string; logo: Sponsor["logo"]; url: string | null };
type Shown = { sponsors: ShownSponsor[]; tags: string[] };

const show = (s: Sponsor, url = s.default_url): ShownSponsor => ({ name: s.name, logo: s.logo, url: url || null });

async function allSponsors(): Promise<{ all: Sponsor[]; tags: string[] }> {
	const { entries, error, cacheHint } = await getEmDashCollection("sponsors");
	if (error) throw error;
	return { all: entries.map((e) => e.data as Sponsor), tags: [...(cacheHint?.tags ?? [])] };
}

/** Today's sponsors, for the home page. The order moves on by one each day. */
export async function currentSponsors(timeZone: string, now = new Date()): Promise<Shown> {
	const { all, tags } = await allSponsors();
	const today = dayIn(now, timeZone);
	return { sponsors: inTurn(all.filter((s) => covers(s, today, timeZone)), dayTurn(today)).map((s) => show(s)), tags };
}

/**
 * An episode's sponsors: every one whose dates cover its publish date, each
 * with the episode's own link (`sponsor_links`) if it has one, otherwise the
 * sponsor's default link.
 */
export async function episodeSponsors(ep: EpisodeData, timeZone: string): Promise<Shown> {
	const { all, tags } = await allSponsors();
	if (!ep.publishedAt) return { sponsors: [], tags };
	const day = dayIn(ep.publishedAt, timeZone);
	const sponsors = inTurn(all.filter((s) => covers(s, day, timeZone)), episodeTurn(ep.episode_number));
	if (!sponsors.length) return { sponsors: [], tags };

	const links = await allReferences<{ url?: string }>("episodes", ep.id, "sponsor_links");
	tags.push(...links.tags);
	const urls = new Map<string, string>();
	// Oldest first (ids sort by when they were made), so the newest wins if an
	// episode has two links for one sponsor.
	const rows = links.entries.map((e) => e.data).sort((a, b) => (a.id < b.id ? -1 : 1));
	const owners = await Promise.all(rows.map((row) => allReferences<Sponsor>("sponsor_links", row.id, "sponsor")));
	rows.forEach((row, i) => {
		tags.push(...owners[i].tags);
		for (const owner of owners[i].entries) if (row.url) urls.set(owner.data.id, row.url);
	});
	return { sponsors: sponsors.map((s) => show(s, urls.get(s.id) ?? s.default_url)), tags };
}
