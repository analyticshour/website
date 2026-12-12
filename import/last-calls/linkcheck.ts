// Check each link: live, redirected (with the final URL) or dead, and read the
// page's title and og:type for the kind pass. Dead links get an Internet
// Archive snapshot where one exists. docs/requirements/…, section 3.
//
// Polite: at most 4 requests at a time and one per site per second (one per 8
// seconds for the Internet Archive, one per 3 for the sites we link most), a named
// user agent, retries with backoff on 429/5xx/network errors. Results are
// cached (import/.work/link-check.json) as they come in, so an interrupted run
// picks up where it stopped. Checks that failed (timeouts, 5xx) are tried again
// on the next run. A site that refuses 8 times in a row is left alone.
import { lookup } from "node:dns/promises";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Page } from "./kinds.ts";

export type Status = "live" | "redirected" | "dead" | "hijacked" | "blocked" | "error" | "no-url" | "aph-episode" | "own-site";
export type Check = {
	url: string;
	status: Status;
	code: number | null;
	finalUrl: string | null;
	page: Page | null;
	archiveUrl: string | null;
	archivePage: Page | null;
	archiveLooked?: boolean;
	error?: string;
	checkedAt: string;
};

/** A live page that plainly isn't the one linked: spam that took over the domain, or a parked/for-sale page. */
const HIJACKED =
	/\b(?:togel|toto|slot(?:s| gacor| online)?|gacor|judi|casino|poker|sbobet|betting|bandar|viagra|cialis|porn|xxx|escorts?)\b|domain (?:name )?(?:is |may be )?for sale|buy this domain|this domain is parked|hugedomains|sedo\.com|afternic/i;

/** No network: the run stops rather than marking links dead. Rerun to go on. */
export class OfflineError extends Error {
	constructor() {
		super("no network connection; rerun to go on from here");
	}
}

const UA = "APH-link-check/0.1 (+https://analyticshour.io; podcast show-notes link check)";
const MAX_BYTES = 400_000;

/** Milliseconds between requests to one site; the Archive answers 429 to anything quicker. */
const gapFor = (host: string) => /(^|\.)archive\.org$/.test(host) ? 8000 : /(^|\.)(amazon|linkedin|twitter|x|youtube|wikipedia)\.(com|org)$/.test(host) ? 3000 : 1000;

export class LinkChecker {
	cache: Record<string, Check> = {};
	lastHit = new Map<string, number>();
	active = 0;
	queue: (() => void)[] = [];
	/** Refusals in a row, per site. */
	refusals = new Map<string, number>();
	unsaved = 0;
	/** The last link in line, per site. */
	lines = new Map<string, Promise<unknown>>();
	cacheFile: string;
	maxAgeDays: number;
	/** Try failed checks again, however recent. */
	retryFailed: boolean;
	/** URLs fetched in this run (not answered from the cache). */
	fetched: string[] = [];
	constructor(cacheFile: string, maxAgeDays = 7, retryFailed = true) {
		this.retryFailed = retryFailed;
		this.cacheFile = cacheFile;
		this.maxAgeDays = maxAgeDays;
		if (existsSync(cacheFile)) this.cache = JSON.parse(readFileSync(cacheFile, "utf8"));
	}
	save() {
		// Write aside, then swap: an interrupt can't leave half a file.
		writeFileSync(`${this.cacheFile}.tmp`, JSON.stringify(this.cache, null, 1));
		renameSync(`${this.cacheFile}.tmp`, this.cacheFile);
		this.unsaved = 0;
	}

	async slot<T>(fn: () => Promise<T>): Promise<T> {
		if (this.active >= 4) await new Promise<void>((r) => this.queue.push(r));
		this.active++;
		try {
			return await fn();
		} finally {
			this.active--;
			this.queue.shift()?.();
		}
	}
	/** One link at a time per site, waiting for the site's turn before taking one of the 4 slots. */
	async inTurn<T>(url: string, fn: () => Promise<T>): Promise<T> {
		let host = "";
		try {
			host = new URL(url).host;
		} catch {
			return fn();
		}
		const before = this.lines.get(host) ?? Promise.resolve();
		const mine = before.then(async () => {
			const wait = (this.lastHit.get(host) ?? 0) + gapFor(host) - Date.now();
			if (wait > 0) await new Promise((r) => setTimeout(r, wait));
			return this.slot(fn);
		});
		this.lines.set(host, mine.catch(() => {}));
		return mine;
	}
	async politeFetch(url: string, init: RequestInit = {}, timeout = 15_000): Promise<Response> {
		const host = new URL(url).host;
		for (;;) {
			const gap = gapFor(host);
			const wait = (this.lastHit.get(host) ?? 0) + gap - Date.now();
			if (wait <= 0) break;
			await new Promise((r) => setTimeout(r, wait));
		}
		this.lastHit.set(host, Date.now());
		return fetch(url, {
			...init,
			redirect: "manual",
			signal: AbortSignal.timeout(timeout),
			headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-language": "en" },
		});
	}

	/**
	 * `when`: the episode's date (YYYY-MM-DD); archive copies are looked up near
	 * it. `label`: what the show notes call the link; a spam or parked page is
	 * "hijacked" only when its title shares no word with the label.
	 */
	async check(url: string, when?: string, label = ""): Promise<Check> {
		if (!url) return { url, status: "no-url", code: null, finalUrl: null, page: null, archiveUrl: null, archivePage: null, checkedAt: new Date().toISOString() };
		// Another APH episode (a relative link in the show notes, or the old site): not fetched.
		if (/^\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/?$/.test(url) || /^https?:\/\/(?:www\.)?analyticshour\.io\/\d{4}\//.test(url))
			return { url, status: "aph-episode", code: null, finalUrl: null, page: null, archiveUrl: null, archivePage: null, checkedAt: new Date().toISOString() };
		// Our own pages and files, and mail links: nothing to check from outside.
		if (/^\/|^mailto:/.test(url) || /^https?:\/\/([\w-]+\.)?analyticshour\.io(\/|$)/.test(url))
			return { url, status: "own-site", code: null, finalUrl: null, page: null, archiveUrl: null, archivePage: null, checkedAt: new Date().toISOString() };
		const hit = this.retryFailed && this.cache[url]?.status === "error" ? undefined : this.cache[url];
		const fresh = hit && Date.now() - Date.parse(hit.checkedAt) < this.maxAgeDays * 864e5;
		if (!fresh) this.fetched.push(url);
		const res = fresh ? hit : await this.inTurn(url, () => this.fetchFollow(url));
		if ((res.status === "live" || res.status === "redirected") && this.hijacked(res.page, label)) res.status = "hijacked";
		if ((res.status === "dead" || res.status === "hijacked") && res.archiveUrl === null && !res.archiveLooked) {
			const hijacked = res.status === "hijacked";
			// Save the page result first: the archive lookups are slow.
			this.cache[url] = res;
			const snap = await this.archive(url, when, hijacked);
			res.archiveUrl = snap ?? null;
			res.archiveLooked = snap !== undefined;
			// For a hijacked link, read the copy: never point readers at the
			// hijacker's page. The Archive often refuses this (429): then the
			// sheet says the copy is unread, and the date limit in archive() is
			// the safeguard.
			if (snap && hijacked) {
				res.archivePage = (await this.fetchFollow(snap)).page;
				if (this.hijacked(res.archivePage, label)) res.archiveUrl = null;
			}
		}
		this.cache[url] = res;
		if (++this.unsaved >= 20) this.save();
		return res;
	}

	hijacked(page: Page | null, label: string): boolean {
		const title = `${page?.title ?? ""} ${page?.siteName ?? ""}`.toLowerCase();
		if (!HIJACKED.test(title)) return false;
		return !label.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.length >= 4 && title.includes(w));
	}

	/** Count refusals per site; true when the site is to be left alone. */
	refused(url: string, yes: boolean) {
		const host = new URL(url).host;
		this.refusals.set(host, yes ? (this.refusals.get(host) ?? 0) + 1 : 0);
	}
	leaveAlone(url: string): boolean {
		return (this.refusals.get(new URL(url).host) ?? 0) >= 8;
	}

	/** Follow redirects by hand (to record the final URL); retry twice with backoff. */
	async fetchFollow(start: string): Promise<Check> {
		const base = { url: start, archiveUrl: null, archivePage: null, checkedAt: new Date().toISOString() };
		let lastErr = "";
		for (let attempt = 0; attempt < 3; attempt++) {
			if (attempt) await new Promise((r) => setTimeout(r, attempt * 2000));
			try {
				let url = start;
				for (let hop = 0; hop < 10; hop++) {
					if (this.leaveAlone(url)) return { ...base, status: "blocked", code: null, finalUrl: url, page: null, error: "not asked: the site refused 8 checks in a row" };
					const r = await this.politeFetch(url);
					this.refused(url, [401, 403, 405, 406, 429, 500, 503, 999].includes(r.status));
					if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
						await r.body?.cancel();
						url = new URL(r.headers.get("location")!, url).toString();
						continue;
					}
					if (r.status === 999) {
						await r.body?.cancel();
						return { ...base, status: "blocked", code: 999, finalUrl: url, page: null };
					}
					if (r.status === 429 || r.status >= 500) {
						lastErr = `HTTP ${r.status}`;
						const ra = Number(r.headers.get("retry-after"));
						await r.body?.cancel();
						if (ra > 0 && ra <= 10) await new Promise((res) => setTimeout(res, ra * 1000));
						throw new Error(lastErr);
					}
					const moved = norm(url) !== norm(start);
					if (r.status >= 200 && r.status < 300) {
						const page = await readPage(r);
						return { ...base, status: moved ? "redirected" : "live", code: r.status, finalUrl: url, page };
					}
					await r.body?.cancel();
					// Bot walls (Amazon, LinkedIn's 999, Cloudflare) aren't proof the page is gone.
					if ([401, 403, 405, 406, 999].includes(r.status)) return { ...base, status: "blocked", code: r.status, finalUrl: url, page: null };
					return { ...base, status: r.status === 404 || r.status === 410 ? "dead" : "error", code: r.status, finalUrl: url, page: null, ...(r.status === 404 || r.status === 410 ? {} : { error: `HTTP ${r.status}` }) };
				}
				return { ...base, status: "error", code: null, finalUrl: null, page: null, error: "too many redirects" };
			} catch (e) {
				const err = e as Error & { cause?: { code?: string } };
				lastErr = err.cause?.code ?? err.message;
				// A name that doesn't resolve won't on a retry either.
				// (Unless it's our own connection that is down: then stop, don't call links dead.)
				if (lastErr === "ENOTFOUND") await lookup("www.cloudflare.com").catch(() => Promise.reject(new OfflineError()));
				if (lastErr === "ENOTFOUND") return { ...base, status: "dead", code: null, finalUrl: null, page: null, error: "domain not found" };
			}
		}
		return { ...base, status: lastErr === "HTTP 429" ? "blocked" : "error", code: Number(lastErr.match(/^HTTP (\d+)/)?.[1]) || null, finalUrl: null, page: null, error: lastErr };
	}

	/**
	 * The Internet Archive's good copy (HTTP 200) closest to the episode's
	 * date, from its full index. For a hijacked domain, only a copy from
	 * before or within a year of the episode: a later one may be the
	 * hijacker's. null when there is none; undefined when the Archive didn't
	 * answer, so the next run looks again.
	 */
	async archive(url: string, when: string | undefined, hijacked: boolean): Promise<string | null | undefined> {
		const day = (when ?? "").slice(0, 10).replace(/-/g, "");
		if (hijacked && !day) return null;
		const q = new URLSearchParams({ url, output: "json", fl: "timestamp,original", filter: "statuscode:200", limit: "1" });
		if (day) q.set("closest", day), q.set("sort", "closest");
		if (hijacked) q.set("to", String(Number(day) + 10000));
		for (let attempt = 0; attempt < 4; attempt++) {
			if (attempt) await new Promise((r) => setTimeout(r, attempt * 4000));
			try {
				const r = await this.politeFetch(`https://web.archive.org/cdx/search/cdx?${q}`, {}, 45_000);
				if (!r.ok) {
					await r.body?.cancel();
					continue;
				}
				const text = await r.text();
				const rows = text.trim() ? (JSON.parse(text) as string[][]) : [];
				const hit = rows[1];
				if (!hit || !/^\d{14}$/.test(hit[0])) return null;
				if (hijacked && Number(hit[0].slice(0, 8)) > Number(day) + 10000) return null;
				return `https://web.archive.org/web/${hit[0]}/${hit[1]}`;
			} catch {
				/* retry */
			}
		}
		return undefined;
	}
}

function norm(u: string): string {
	try {
		const x = new URL(u);
		return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/+$/, "") + x.search).toLowerCase();
	} catch {
		return u;
	}
}

async function readPage(r: Response): Promise<Page> {
	const contentType = r.headers.get("content-type") ?? "";
	if (!/html|xml/i.test(contentType)) {
		await r.body?.cancel();
		return { contentType };
	}
	const reader = r.body!.getReader();
	const chunks: Uint8Array[] = [];
	let n = 0;
	while (n < MAX_BYTES) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		n += value.length;
	}
	await reader.cancel().catch(() => {});
	const html = new TextDecoder().decode(Buffer.concat(chunks));
	const meta = (prop: string) =>
		html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1] ??
		html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`, "i"))?.[1];
	const title = decode(meta("og:title") ?? html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
	const born = /wikipedia\.org/.test(r.url) || /wikipedia/i.test(meta("og:site_name") ?? "") ? /class="bday"|>Born<\/th>/.test(html) : undefined;
	return { contentType, title: title.replace(/\s+/g, " ").trim() || undefined, ogType: meta("og:type"), siteName: meta("og:site_name"), ...(born === undefined ? {} : { born }) };
}

function decode(s: string): string {
	return s
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;|&apos;|&#x27;/g, "'")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}
