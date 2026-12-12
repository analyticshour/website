// Check each link: live, redirected (with the final URL) or dead, and read the
// page's title and og:type for the kind pass. Dead links get an Internet
// Archive snapshot where one exists. docs/requirements/…, section 3.
//
// Polite: at most 4 requests at a time and one per site per second, a named
// user agent, retries with backoff on 429/5xx/network errors. Results are
// cached (import/.work/link-check.json) so a rerun doesn't fetch again.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Page } from "./kinds.ts";

export type Status = "live" | "redirected" | "dead" | "blocked" | "error" | "no-url" | "aph-episode";
export type Check = {
	url: string;
	status: Status;
	code: number | null;
	finalUrl: string | null;
	page: Page | null;
	archiveUrl: string | null;
	archivePage: Page | null;
	error?: string;
	checkedAt: string;
};

const UA = "APH-link-check/0.1 (+https://analyticshour.io; podcast show-notes link check)";
const MAX_BYTES = 400_000;

export class LinkChecker {
	cache: Record<string, Check> = {};
	lastHit = new Map<string, number>();
	active = 0;
	queue: (() => void)[] = [];
	cacheFile: string;
	maxAgeDays: number;
	constructor(cacheFile: string, maxAgeDays = 7) {
		this.cacheFile = cacheFile;
		this.maxAgeDays = maxAgeDays;
		if (existsSync(cacheFile)) this.cache = JSON.parse(readFileSync(cacheFile, "utf8"));
	}
	save() {
		writeFileSync(this.cacheFile, JSON.stringify(this.cache, null, 1));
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
	async politeFetch(url: string, init: RequestInit = {}): Promise<Response> {
		const host = new URL(url).host;
		for (;;) {
			const wait = (this.lastHit.get(host) ?? 0) + 1000 - Date.now();
			if (wait <= 0) break;
			await new Promise((r) => setTimeout(r, wait));
		}
		this.lastHit.set(host, Date.now());
		return fetch(url, {
			...init,
			redirect: "manual",
			signal: AbortSignal.timeout(15_000),
			headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-language": "en" },
		});
	}

	async check(url: string): Promise<Check> {
		if (!url) return { url, status: "no-url", code: null, finalUrl: null, page: null, archiveUrl: null, archivePage: null, checkedAt: new Date().toISOString() };
		// Another APH episode (a relative link in the show notes, or the old site): not fetched.
		if (/^\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/?$/.test(url) || /^https?:\/\/(?:www\.)?analyticshour\.io\/\d{4}\//.test(url))
			return { url, status: "aph-episode", code: null, finalUrl: null, page: null, archiveUrl: null, archivePage: null, checkedAt: new Date().toISOString() };
		const hit = this.cache[url];
		if (hit && Date.now() - Date.parse(hit.checkedAt) < this.maxAgeDays * 864e5) return hit;
		const res = await this.slot(() => this.fetchFollow(url));
		if (res.status === "dead") {
			const snap = await this.slot(() => this.archive(url));
			res.archiveUrl = snap;
			if (snap) res.archivePage = (await this.slot(() => this.fetchFollow(snap))).page;
		}
		this.cache[url] = res;
		return res;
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
					const r = await this.politeFetch(url);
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
					return { ...base, status: "dead", code: r.status, finalUrl: url, page: null };
				}
				return { ...base, status: "error", code: null, finalUrl: null, page: null, error: "too many redirects" };
			} catch (e) {
				const err = e as Error & { cause?: { code?: string } };
				lastErr = err.cause?.code ?? err.message;
				// A name that doesn't resolve won't on a retry either.
				if (lastErr === "ENOTFOUND") return { ...base, status: "dead", code: null, finalUrl: null, page: null, error: "domain not found" };
			}
		}
		return { ...base, status: lastErr.startsWith("HTTP 5") ? "dead" : "error", code: null, finalUrl: null, page: null, error: lastErr };
	}

	async archive(url: string): Promise<string | null> {
		try {
			const r = await this.politeFetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`);
			if (!r.ok) return null;
			const j = (await r.json()) as { archived_snapshots?: { closest?: { available?: boolean; url?: string } } };
			const c = j.archived_snapshots?.closest;
			return c?.available && c.url ? c.url.replace(/^http:/, "https:") : null;
		} catch {
			return null;
		}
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
	return { contentType, title: title.replace(/\s+/g, " ").trim() || undefined, ogType: meta("og:type"), siteName: meta("og:site_name") };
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
