// Does episode search work on a site? (docs/decisions/0003-site-search.md)
//
//   node scripts/check-search.ts <site-url>      # from site/
//
// Asks the site itself, as a visitor would: /search/?q=attribution must answer
// with #28, "Attribution!", first, and /search/?q=privacy with the Privacy Policy
// page (pages have an index of their own). The admin's Search box proves nothing: it can
// be ticked with no index behind it. Reads only. EMDASH_HEADERS (the Cloudflare
// Access service token) is sent if set, and never printed.
//
// Exit 0: works. 1: search is off, or finds the wrong thing. 2: couldn't tell.
//
// Used by scripts/deploy-production.sh around every schema script, and by
// import/transform.ts and import/pages.ts before and after a run.
import { pathToFileURL } from "node:url";

export type SearchState = { state: "works" | "off" | "wrong" | "unknown"; detail: string; /** What to do about it, when it isn't episode search that failed. */ help?: string };

export const TURN_ON =
	'In the admin: Content Types > Episodes > under Features untick Search if it is ticked and save, then tick Search and save. Then check that /search/?q=attribution shows #28, "Attribution!", first.';

const FIX_PAGES = "Episode search itself works. Check that the Privacy Policy page is published at /privacy-policy/; if it is: in the admin, Content Types > Pages, untick Search, save, tick it again and save.";
/** What a person does about a search that is off or wrong. */
export const helpFor = (s: SearchState) => s.help ?? TURN_ON;

/** What a search page says: its HTTP status and HTML. */
export function readSearchPage(status: number, html: string): SearchState {
	if (status === 503) return { state: "off", detail: "/search/ says search isn't working (HTTP 503)" };
	if (status !== 200) return { state: "unknown", detail: `/search/ answered HTTP ${status}` };
	const main = html.split(/<main\b/)[1] ?? "";
	const first = main.match(/href="(\/\d{4}\/\d{2}\/\d{2}\/[^"]+)"/)?.[1];
	if (!first) return { state: "wrong", detail: '"attribution" finds no episode' };
	return /\/0?28-/.test(first) ? { state: "works", detail: '"attribution" shows #28 first' } : { state: "wrong", detail: `"attribution" shows ${first} first, not #28` };
}

/** Whether a search for "privacy" finds the Privacy Policy page. */
export const findsPrivacyPage = (html: string) => /href="\/privacy-policy\/?"/.test((html.split(/<main\b/)[1] ?? "").split("</main>")[0]);

/**
 * Asks the site, three times at most: a deploy or a slow start can drop one request.
 * After a 429 (the zone's rate-limit rule on /search/, docs/production.md "Rate
 * limits": it blocks for 10 seconds) it waits that out before asking again.
 */
export async function checkSearch(url: string): Promise<SearchState> {
	let result = await ask(url);
	for (let i = 0; i < 2 && result.state === "unknown"; i++) {
		await new Promise((r) => setTimeout(r, / HTTP 429\b/.test(result.detail) ? 11_000 : 3000));
		result = await ask(url);
	}
	return result;
}

async function ask(url: string): Promise<SearchState> {
	const headers: Record<string, string> = {};
	for (const line of (process.env.EMDASH_HEADERS ?? "").split("\n")) {
		const at = line.indexOf(":");
		if (at > 0) headers[line.slice(0, at).trim()] = line.slice(at + 1).trim();
	}
	try {
		const search = async (q: string) => {
			const res = await fetch(`${url.replace(/\/$/, "")}/search/?q=${q}`, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
			return { status: res.status, html: await res.text() };
		};
		const episodes = await search("attribution");
		const result = readSearchPage(episodes.status, episodes.html);
		if (result.state !== "works") return result;
		const pages = await search("privacy");
		if (pages.status !== 200) return { state: "unknown", detail: `/search/?q=privacy answered HTTP ${pages.status}` };
		return findsPrivacyPage(pages.html) ? result : { state: "wrong", detail: '"privacy" doesn\'t find the Privacy Policy page', help: FIX_PAGES };
	} catch (e) {
		return { state: "unknown", detail: `/search/ didn't answer (${(e as Error).name})` };
	}
}

/** After an import: fails the run if search doesn't work now, unless it was already off before. */
export async function checkSearchStillWorks(url: string, before: SearchState) {
	const now = await checkSearch(url);
	const line = afterRun(before, now);
	(line.fail ? console.error : console.log)(line.text);
	if (line.fail) process.exitCode = 1;
}

export function afterRun(before: SearchState, now: SearchState): { fail: boolean; text: string } {
	if (now.state === "works") return { fail: false, text: `search: works (${now.detail})` };
	if (now.state === "unknown") return { fail: true, text: `error: couldn't check search after this run: ${now.detail}. Open /search/?q=attribution and look: #28, "Attribution!", must come first` };
	if (before.state === "works") return { fail: true, text: `error: search worked before this run and doesn't now: ${now.detail}. ${helpFor(now)}` };
	if (before.state === "unknown") return { fail: true, text: `error: search doesn't work, and it couldn't be checked before this run: ${now.detail}. ${helpFor(now)}` };
	return { fail: false, text: `search: not working, as before this run: ${now.detail}. ${helpFor(now)}` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const url = process.argv[2] ?? "";
	if (!/^https?:\/\/[^\s/]+\/?$/.test(url)) {
		console.error("usage: node scripts/check-search.ts <site-url>");
		process.exit(2);
	}
	const result = await checkSearch(url);
	const { state, detail } = result;
	console.log(`search: ${state === "works" ? "works" : state === "unknown" ? "couldn't check" : "NOT WORKING"} (${detail})`);
	if (state === "off" || state === "wrong") console.log(`to fix it: ${helpFor(result)}`);
	process.exit(state === "works" ? 0 : state === "unknown" ? 2 : 1);
}
