// The completeness check publish/episode.ts runs after writing, on what the site
// holds then (admin edits count). All pass: the episode is scheduled for 1:05 AM
// Eastern on its release date. Any fail: it stays a draft, and the list says
// what is missing (an episode Tim scheduled in the admin stays scheduled, with
// the failures in a banner). Pure: the script gathers the facts, this judges them.

import { SEO_MAX } from "./bundle.ts";

export type CheckResult = { name: string; ok: boolean; detail: string };

export type Facts = {
	title: string | null;
	episodeNumber: number | null;
	/** The bundle says this is a bonus episode (episode_number null). */
	bonus: boolean;
	audioUrl: string | null;
	/** What fetching the audio found (null: not tried, there is no address). */
	audio: { ok: boolean; detail: string } | null;
	featuredImage: boolean;
	photoCreditText: string;
	seoDescription: string | null;
	showNotesText: string;
	transcriptText: string;
	/** When it goes live, and the time now (ms). Live already: publishedAt. */
	releaseAt: string | null;
	publishedAt: string | null;
	now: number;
	/** The bundle has a sponsors list ([] counts: no sponsors, on purpose). */
	sponsorsListed: boolean;
	/** Each listed sponsor: found, published, and its dates cover the release day. */
	sponsors: { slug: string; found: boolean; published: boolean; covers: boolean }[];
	/** The links the script wrote for this episode, and those whose Episode is this episode. */
	links: { slug: string; id: string; episodeSet: boolean; published: boolean }[];
	/** Links given as one of this episode's Last Calls whose Episode isn't this episode (#192). */
	lastCallLinksWithoutEpisode: string[];
	lastCalls: { giver: string; episodeSet: boolean; published: boolean }[];
	sponsorLinks: { sponsor: string; episodeSet: boolean; published: boolean }[];
	/** Records the script made that the bundle no longer lists: the script never deletes. */
	stale: string[];
};

export function completeness(f: Facts): CheckResult[] {
	const r: CheckResult[] = [];
	const add = (name: string, ok: boolean, detail: string) => r.push({ name, ok, detail });
	add("title", !!f.title?.trim() && !/^\s*#\s*\d+/.test(f.title), f.title?.trim() ? f.title : "missing");
	add("number", f.bonus ? f.episodeNumber === null : Number.isInteger(f.episodeNumber), f.bonus ? "bonus episode (no number)" : f.episodeNumber == null ? "missing" : `#${f.episodeNumber}`);
	add("audio URL", !!f.audioUrl && !!f.audio?.ok, !f.audioUrl ? "missing" : (f.audio?.detail ?? "not checked"));
	add("featured image", f.featuredImage, f.featuredImage ? "set" : "missing");
	add("photo credit", !!f.photoCreditText.trim(), f.photoCreditText.trim() || "missing");
	const seo = f.seoDescription?.trim() ?? "";
	add("SEO description", !!seo && seo.length <= SEO_MAX, !seo ? "missing" : seo.length > SEO_MAX ? `${seo.length} characters; must be under 160` : `${seo.length} characters`);
	add("show notes", !!f.showNotesText.trim(), f.showNotesText.trim() ? `${f.showNotesText.trim().length} characters` : "missing");
	add("transcript", !!f.transcriptText.trim(), f.transcriptText.trim() ? `${f.transcriptText.trim().length} characters` : "missing");
	if (f.publishedAt) add("publish date", true, `live since ${f.publishedAt}`);
	else if (!f.releaseAt) add("publish date", false, "missing");
	else add("publish date", Date.parse(f.releaseAt) > f.now, Date.parse(f.releaseAt) > f.now ? f.releaseAt : `${f.releaseAt} has passed (rerun with --at <a later time>)`);
	const badSponsors = f.sponsors.filter((s) => !s.found || !s.published || !s.covers);
	const badSponsorLinks = f.sponsorLinks.filter((s) => !s.episodeSet || !s.published);
	add(
		"sponsors",
		f.sponsorsListed && !badSponsors.length && !badSponsorLinks.length,
		!f.sponsorsListed
			? 'missing: the bundle has no "sponsors" list ([] for none)'
			: [
					...badSponsors.map((s) => `${s.slug}: ${!s.found ? "no such sponsor" : !s.published ? "not published" : "its dates don't cover the release day (fix them in the admin)"}`),
					...badSponsorLinks.map((s) => `${s.sponsor}'s link for this episode: ${!s.episodeSet ? "Episode not set" : "not published"}`),
				].join("; ") || (f.sponsors.length ? f.sponsors.map((s) => s.slug).join(", ") : "none, on purpose"),
	);
	const badLinks = f.links.filter((l) => !l.episodeSet || !l.published);
	const badCalls = f.lastCalls.filter((c) => !c.episodeSet || !c.published);
	add(
		"links' Episode",
		!badLinks.length && !badCalls.length && !f.lastCallLinksWithoutEpisode.length,
		[
			...badLinks.map((l) => `${l.slug}: ${!l.episodeSet ? "Episode not set" : "not published"}`),
			...badCalls.map((c) => `Last Call of ${c.giver}: ${!c.episodeSet ? "Episode not set" : "not published"}`),
			...f.lastCallLinksWithoutEpisode.map((s) => `${s}: a Last Call link whose Episode isn't this episode`),
		].join("; ") || `${f.links.length} links, ${f.lastCalls.length} Last Calls`,
	);
	add("no leftovers", !f.stale.length, f.stale.length ? `no longer in the bundle; the script never deletes, so remove them in the admin: ${f.stale.join(", ")}` : "none");
	return r;
}
