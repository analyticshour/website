// The old WordPress guest pages, /guests/<slug>/ (196 of them), go to that guest's
// episodes on /episodes/ (Tim, Dec 20; until then, a search). A slug WordPress had
// that is no guest here goes to /episodes/ itself (the filter drops a guest it
// doesn't know). No imports: the tests load this file without Astro.

/** WordPress slugs whose guest is under another slug here (import/data/guests.json "rename"). */
const RENAMED: Record<string, string> = {
	// Misspelled on WordPress; the episode says Stacey.
	"stacy-goers": "stacey-goers",
};

/** WordPress slugs that name hosts, who are hosts on every appearance (Tim, Dec 20): to /hosts/. */
const HOSTS = new Set(["moe-kiss", "val-kroll", "julie-hoyer", "jim-cain", "julie-hoyer-and-val-kroll"]);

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
	if (HOSTS.has(slug)) to = "/hosts/";
	else if (!NOT_GUESTS.has(slug)) q.append("guest", Object.hasOwn(RENAMED, slug) ? RENAMED[slug] : slug);
	for (const [k, v] of params) if (k !== "guest" && k !== "topic" && k !== "page" && k !== "cursor") q.append(k, v);
	const qs = q.toString();
	return qs ? `${to}?${qs}` : to;
}
