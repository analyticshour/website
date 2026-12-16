// Does episode search work on a site? (docs/decisions/0003-site-search.md)
//
//   node scripts/check-search.ts <site-url>      # from site/
//
// Asks the site itself, as a visitor would: /search/?q=attribution must answer
// with #28, "Attribution!", first. The admin's Search box proves nothing: it can
// be ticked with no index behind it. Reads only. EMDASH_HEADERS (the Cloudflare
// Access service token) is sent if set, and never printed.
//
// Exit 0: works. 1: search is off, or finds the wrong thing. 2: couldn't tell.
//
// Used by scripts/deploy-production.sh around every schema script, and by
// import/transform.ts and import/pages.ts before and after a run.
import { pathToFileURL } from "node:url";

export type SearchState = { state: "works" | "off" | "wrong" | "unknown"; detail: string };

export const TURN_ON =
	'In the admin: Content Types > Episodes > under Features untick Search if it is ticked and save, then tick Search and save. Then check that /search/?q=attribution shows #28, "Attribution!", first.';

/** What a search page says: its HTTP status and HTML. */
export function readSearchPage(status: number, html: string): SearchState {
	if (status === 503) return { state: "off", detail: "/search/ says search isn't working (HTTP 503)" };
	if (status !== 200) return { state: "unknown", detail: `/search/ answered HTTP ${status}` };
	const main = html.split(/<main\b/)[1] ?? "";
	const first = main.match(/href="(\/\d{4}\/\d{2}\/\d{2}\/[^"]+)"/)?.[1];
	if (!first) return { state: "wrong", detail: '"attribution" finds no episode' };
	return /\/0?28-/.test(first) ? { state: "works", detail: '"attribution" shows #28 first' } : { state: "wrong", detail: `"attribution" shows ${first} first, not #28` };
}

/** Asks the site, three times at most: a deploy or a slow start can drop one request. */
export async function checkSearch(url: string): Promise<SearchState> {
	let result = await ask(url);
	for (let i = 0; i < 2 && result.state === "unknown"; i++) {
		await new Promise((r) => setTimeout(r, 3000));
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
		const res = await fetch(`${url.replace(/\/$/, "")}/search/?q=attribution`, { headers, redirect: "manual", signal: AbortSignal.timeout(30_000) });
		return readSearchPage(res.status, await res.text());
	} catch (e) {
		return { state: "unknown", detail: `/search/ didn't answer (${(e as Error).name})` };
	}
}

/** After an import: complains, and fails the run, if search worked before it and doesn't now. */
export async function checkSearchStillWorks(url: string, before: SearchState) {
	const now = await checkSearch(url);
	if (now.state === "works") return console.log(`search: works (${now.detail})`);
	if (before.state === "works") {
		console.error(`error: search worked before this run and ${now.state === "unknown" ? "can't be checked now" : "doesn't now"}: ${now.detail}. ${TURN_ON}`);
		process.exitCode = 1;
	} else console.warn(`search: not working, as before this run: ${now.detail}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const url = process.argv[2] ?? "";
	if (!/^https?:\/\/[^\s/]+\/?$/.test(url)) {
		console.error("usage: node scripts/check-search.ts <site-url>");
		process.exit(2);
	}
	const { state, detail } = await checkSearch(url);
	console.log(`search: ${state === "works" ? "works" : state === "unknown" ? "couldn't check" : "NOT WORKING"} (${detail})`);
	process.exit(state === "works" ? 0 : state === "unknown" ? 2 : 1);
}
