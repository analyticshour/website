// The old WordPress guest pages, /guests/<slug>/ (196 of them), go to that guest's
// episodes on /episodes/ (Tim, Dec 20; until then, a search). A slug WordPress had
// that is no guest here goes to /episodes/ itself (the filter drops a guest it
// doesn't know). The tests load this file without Astro.
import { hostsUrl } from "./hosts-url.ts";

/** WordPress slugs whose guest is under another slug here (import/data/guests.json "rename"). */
const RENAMED: Record<string, string> = {
	// Misspelled on WordPress; the episode says Stacey.
	"stacy-goers": "stacey-goers",
};

/**
 * WordPress slugs that name hosts, who are hosts on every appearance (Tim, Dec 20;
 * import/data/guests.json "hosts"): to the hosts on /about/. Jim Cain, a former host, wasn't
 * there then: his goes to #200, his return visit and the only episode WordPress filed him under
 * (written out here: if #200's slug ever changes in the admin, change it here too).
 */
const HOSTS: Record<string, string> = {
	"moe-kiss": hostsUrl(),
	"val-kroll": hostsUrl(),
	"julie-hoyer": hostsUrl(),
	"julie-hoyer-and-val-kroll": hostsUrl(),
	"tim-wilson": hostsUrl(),
	"michael-helbling": hostsUrl(),
	"jim-cain": "/2022/08/23/200-hey-jim-you-dont-look-a-day-over-200-episodes-with-jim-cain/",
};

/** WordPress slugs that were never guests (topics filed as guests). */
const NOT_GUESTS = new Set(["career-development", "industry-trends"]);

/**
 * Where an old guest page goes, or null if the path names no guest. Only the first
 * part counts (WordPress had /guests/<slug>/page/2/ too). Other query parameters
 * are kept (campaign tags).
 */
export function guestFilter(path: string, params: URLSearchParams = new URLSearchParams()): string | null {
	const slug = path.split("/")[0].toLowerCase();
	if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return null;
	const q = new URLSearchParams();
	let to = "/episodes/";
	if (Object.hasOwn(HOSTS, slug)) to = HOSTS[slug];
	else if (!NOT_GUESTS.has(slug)) q.append("guest", Object.hasOwn(RENAMED, slug) ? RENAMED[slug] : slug);
	for (const [k, v] of params) if (k !== "guest" && k !== "topic" && k !== "page" && k !== "cursor") q.append(k, v);
	const qs = q.toString();
	if (!qs) return to;
	// The query goes before the #.
	const [page, hash] = to.split("#");
	return `${page}?${qs}${hash ? `#${hash}` : ""}`;
}
