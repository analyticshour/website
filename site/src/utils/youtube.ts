// YouTube players come from youtube-nocookie.com (#23): YouTube's own address for
// players that set no cookies until someone presses play. No imports: the tests
// load this file without Astro.

const HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"]);

/** The address of the player for a YouTube link of any kind, or null if it isn't a video or a player. */
export function youtubePlayer(link: unknown): string | null {
	if (typeof link !== "string" || !URL.canParse(link)) return null;
	const url = new URL(link);
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	const player = (path: string, search = "") => `https://www.youtube-nocookie.com/embed/${path}${search}`;
	const embedded = HOSTS.has(url.hostname) && url.pathname.match(/^\/embed\/([\w-]+)\/?$/)?.[1];
	// Already a player (or a playlist's): the same one, options included.
	if (embedded) return player(embedded, url.search);

	const id =
		url.hostname === "youtu.be"
			? url.pathname.slice(1).replace(/\/$/, "")
			: HOSTS.has(url.hostname)
				? url.pathname === "/watch"
					? url.searchParams.get("v")
					: url.pathname.match(/^\/(?:shorts|live)\/([\w-]+)\/?$/)?.[1]
				: null;
	if (!id || !/^[\w-]{11}$/.test(id)) return null;
	// "90", "90s" or "1h2m3s"
	const [, h = 0, m = 0, s = 0] = (url.searchParams.get("t") ?? url.searchParams.get("start") ?? "").match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/) ?? [];
	const start = Number(h) * 3600 + Number(m) * 60 + Number(s);
	return player(id, start ? `?start=${start}` : "");
}
