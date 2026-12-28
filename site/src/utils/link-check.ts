// The monthly link check (#18; docs/decisions/0006-link-check.md): every link of
// the public episodes, checked in small steps by a cron of its own, and what it
// finds listed for an admin at /link-check/.
//
// The job only records findings, in link_checks (its own table,
// schema/2026-12-28-create-link-checks.sh). A link itself changes only when an
// admin answers on the page (answerLinks, undoAnswer).
//
// Built for Cloudflare's Free plan: a run may use 10 ms of processing and 50
// requests, and the database 5 million rows read a day. So a run looks at
// LINKS_PER_RUN links, reads only the start of each page, and finds its work
// through an index; only the month's first run reads every link.
//
// Imports nothing that needs Astro, so the tests load this file in plain Node.
import { publicYetSql } from "./public-yet.ts";

/** Must match env.production's second cron in wrangler.jsonc. Staging has none, so nothing runs there. */
export const LINK_CHECK_CRON = "1-59/2 * * * *";
export const LINK_CHECK_PATH = "/link-check/";
const SITE = "https://analyticshour.io";

const LINKS_PER_RUN = 2;
const HOUR = 3_600_000;
/** A problem counts only when it is still there this much later. */
const SECOND_LOOK_MS = 24 * HOUR;
/** "It's fine" keeps a link quiet this long. */
const QUIET_MS = 365 * 24 * HOUR;
/** Looks that never got as far as a result (the run was stopped), and refused archive lookups, before giving up. */
const MAX_TRIES = 4;
const MAX_HOPS = 8;
/** Enough of a page to hold its title. */
const MAX_BYTES = 65_536;
const UA = "APH-link-check/1.0 (+https://analyticshour.io; podcast show-notes link check)";

export interface LinkCheckEnv {
	DB: D1Database;
	/** Tim's Slack DM, as for sticker requests. */
	STICKER_SLACK_WEBHOOK_URL?: string;
}

export type Problem = "dead" | "hijacked" | "moved" | "down" | "refused";
/** What one look at a link found; `problem` null is a working link. */
export type Look = { problem: Problem | null; detail: string; finalUrl: string | null };

// ---------------------------------------------------------------------------
// Looking at a link

/** Spam that took over a domain, or a parked or for-sale page (as in import/last-calls/linkcheck.ts). */
const HIJACKED =
	/\b(?:togel|toto|slot(?:s| gacor| online)?|gacor|judi|casino|poker|sbobet|betting|bandar|viagra|cialis|porn|xxx|escorts?)\b|domain (?:name )?(?:is |may be )?for sale|buy this domain|this domain is parked|hugedomains|sedo\.com|afternic/i;
/** A bot wall that answers 200. */
const WALL = /^(?:just a moment|attention required|access denied|robot check|are you a robot|security check|please verify|verifying you are human)\b/i;
const GONE = /^(?:(?:error )?404\b|(?:page|file|site|content) (?:not found|no longer exists)|not found\b)|\b(?:page not found|404 not found)\b/i;
/** Short links always lead somewhere else, so where they lead isn't news. */
const SHORTENERS = new Set("a.co aka.ms amzn.to apple.co bit.ly buff.ly dlvr.it fb.me g.co goo.gl hubs.la hubs.li hubs.ly is.gd lnkd.in ow.ly spoti.fi t.co tinyurl.com youtu.be".split(" "));
const REFUSALS = new Set([401, 403, 405, 406, 429, 451, 503, 999]);

const host = (url: string) => new URL(url).hostname.replace(/^www\./, "").toLowerCase();
/** "news.bbc.co.uk" and "bbc.co.uk" are one site. */
function site(url: string): string {
	const parts = host(url).split(".");
	return parts.slice(/^(?:co|com|org|net|ac|gov|edu)$/.test(parts.at(-2) ?? "") && parts.length > 2 ? -3 : -2).join(".");
}
const wordsOf = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
function sharesWord(a: string, b: string): boolean {
	const other = wordsOf(b);
	return [...wordsOf(a)].some((w) => other.has(w));
}

/** What a page that answered says about the link: `start` as stored, `end` where it led. */
export function judge(start: string, end: string, title: string, label: string): Look {
	const look = (problem: Problem | null, detail = ""): Look => ({ problem, detail, finalUrl: end === start ? null : end });
	const path = (url: string) => new URL(url).pathname.replace(/\/+$/, "");
	if (WALL.test(title) || (end !== start && /\/(?:login|log-in|signin|sign-in|authwall|uas\/login)\b/i.test(path(end)))) return look("refused", "asks for a sign-in or a bot check");
	const fits = sharesWord(title, label);
	if (HIJACKED.test(title) && !fits) return look("hijacked", `now shows “${title.slice(0, 80)}”`);
	if (GONE.test(title) && !fits) return look("dead", `the page says “${title.slice(0, 80)}”`);
	if (SHORTENERS.has(host(start))) return look(null);
	const elsewhere = site(start) !== site(end);
	if (!elsewhere && !path(end) && !new URL(end).search && path(start)) return look("moved", "now leads to the site's home page");
	if (elsewhere && !fits) return look("moved", `now leads to ${host(end)}${title ? `: “${title.slice(0, 80)}”` : ""}`);
	return look(null);
}

/** The page's title, from its first MAX_BYTES. */
async function readTitle(res: Response): Promise<string> {
	if (!res.body || !/html/i.test(res.headers.get("content-type") ?? "")) {
		await res.body?.cancel();
		return "";
	}
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let html = "";
	for (let read = 0; read < MAX_BYTES; ) {
		const { done, value } = await reader.read();
		if (done) break;
		read += value.length;
		const from = Math.max(0, html.length - 8);
		html += decoder.decode(value, { stream: true });
		if (/<\/title/i.test(html.slice(from))) break;
	}
	await reader.cancel().catch(() => {});
	const text = html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? "";
	return text
		.replace(/&#(\d+);/g, (all, n) => (Number(n) < 0x110000 ? String.fromCodePoint(Number(n)) : all))
		.replace(/&(quot|apos|lt|gt|nbsp|amp);/g, (_, n) => ({ quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", amp: "&" })[n as string]!)
		.replace(/\s+/g, " ")
		.trim();
}

const get = (url: string, timeout = 15_000, accept = "text/html,application/xhtml+xml,*/*;q=0.8") =>
	fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { "user-agent": UA, accept, "accept-language": "en" } });

/** True when the domain itself is gone. A Worker's fetch can't tell that from a site that is down. */
async function domainGone(url: string): Promise<boolean> {
	try {
		const res = await get(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(new URL(url).hostname)}&type=A`, 8000, "application/dns-json");
		return res.ok && ((await res.json()) as { Status?: number }).Status === 3;
	} catch {
		return false;
	}
}

/** YouTube answers 200 for videos that are gone; its oEmbed address doesn't. */
function youtubeCheck(url: string): string | null {
	const u = new URL(url);
	const video = host(url) === "youtu.be" ? u.pathname.length > 1 : host(url) === "youtube.com" && u.pathname === "/watch" && u.searchParams.has("v");
	return video ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}` : null;
}

export async function lookAt(start: string, label: string): Promise<Look> {
	let url = start;
	const down = async (detail: string): Promise<Look> =>
		(await domainGone(url)) ? { problem: "dead", detail: "the web address no longer exists", finalUrl: url === start ? null : url } : { problem: "down", detail, finalUrl: url === start ? null : url };
	try {
		const youtube = youtubeCheck(start);
		if (youtube) {
			const res = await get(youtube);
			await res.body?.cancel();
			if (res.status === 404 || res.status === 400) return { problem: "dead", detail: "YouTube has no such video", finalUrl: null };
			// 401: the video is there, but can't be embedded.
			if (res.ok || res.status === 401) return { problem: null, detail: "", finalUrl: null };
			return { problem: "refused", detail: `YouTube answered HTTP ${res.status}`, finalUrl: null };
		}
		for (let hop = 0; hop < MAX_HOPS; hop++) {
			const res = await get(url);
			const to = res.headers.get("location");
			if (res.status >= 300 && res.status < 400 && to) {
				await res.body?.cancel();
				const next = new URL(to, url);
				if (!/^https?:$/.test(next.protocol)) return { problem: "refused", detail: "opens an app", finalUrl: null };
				url = next.toString();
				continue;
			}
			if (res.ok) return judge(start, url, await readTitle(res), label);
			await res.body?.cancel();
			const finalUrl = url === start ? null : url;
			if (res.status === 404 || res.status === 410) return { problem: "dead", detail: `page not found (HTTP ${res.status})`, finalUrl };
			if (REFUSALS.has(res.status)) return { problem: "refused", detail: `HTTP ${res.status}`, finalUrl };
			return await down(`the site answers with an error (HTTP ${res.status})`);
		}
		// A site that wants cookies sends a visitor without them round in circles.
		return { problem: "refused", detail: "redirects in circles", finalUrl: null };
	} catch (error) {
		return await down((error as Error).name === "TimeoutError" ? "the site doesn't answer" : "the site can't be reached");
	}
}

/**
 * The Internet Archive's good copy closest to the episode's date. For a
 * hijacked link or one that leads elsewhere, only one from before a year after
 * the episode: a later one may already be the wrong page. null: there is none.
 * undefined: the Archive didn't answer.
 */
export async function archiveCopy(url: string, date: string, problem: Problem): Promise<string | null | undefined> {
	const day = date.slice(0, 10).replace(/-/g, "");
	const q = new URLSearchParams({ url, output: "json", fl: "timestamp,original", filter: "statuscode:200", limit: "1", closest: day, sort: "closest" });
	const limit = problem === "dead" || problem === "down" ? null : Number(day) + 10_000;
	if (limit) q.set("to", String(limit));
	try {
		const res = await get(`https://web.archive.org/cdx/search/cdx?${q}`, 45_000, "application/json");
		if (!res.ok) {
			await res.body?.cancel();
			return undefined;
		}
		const text = (await res.text()).trim();
		const hit = text ? (JSON.parse(text) as string[][])[1] : undefined;
		if (!hit || !/^\d{14}$/.test(hit[0]) || !/^https?:\/\//.test(hit[1])) return null;
		if (limit && Number(hit[0].slice(0, 8)) > limit) return null;
		return `https://web.archive.org/web/${hit[0]}/${hit[1]}`;
	} catch {
		return undefined;
	}
}

// ---------------------------------------------------------------------------
// The job

const relation = `(SELECT id FROM _emdash_relations WHERE slug = 'links_episode')`;
/**
 * A link and its episode: in a reference the link is the parent and the episode
 * the child. The CROSS JOINs keep SQLite to this order, from the link to its
 * episode by index: left to itself it read over a million rows for the month's
 * first run.
 */
const withEpisode = `ec_links l
	CROSS JOIN _emdash_content_references r ON r.parent_group = l.translation_group AND r.relation_id = ${relation}
	CROSS JOIN ec_episodes e ON e.translation_group = r.child_group`;
/** Links the site shows as they are: not those already marked dead, nor our own pages. */
const checkable = `l.status = 'published' AND l.deleted_at IS NULL AND l.label <> ''
	AND (l.url LIKE 'http://%' OR l.url LIKE 'https://%')
	AND l.url NOT LIKE '%://analyticshour.io%' AND l.url NOT LIKE '%://www.analyticshour.io%'
	AND COALESCE(l.last_status, '') NOT IN ('dead', 'hijacked')
	AND ${publicYetSql("e")}`;

/**
 * The month's first run: queue every link, spread over the first hour so that
 * one site's links don't come together. Answers from last month go, except
 * "it's fine" while it lasts; whatever is still open stays open.
 */
async function startMonth(env: LinkCheckEnv, month: string, now: Date): Promise<void> {
	const at = now.toISOString();
	await env.DB.batch([
		env.DB.prepare(`DELETE FROM link_checks WHERE (state = 'answered' AND (quiet_until IS NULL OR quiet_until <= ?))
			OR NOT EXISTS (SELECT 1 FROM ${withEpisode} WHERE l.id = link_checks.link_id AND l.url = link_checks.url AND ${checkable})`).bind(at),
		env.DB.prepare(
			`INSERT INTO link_checks (link_id, url, state, stage, tries, due_at)
				SELECT l.id, l.url, 'ok', 'look', 0, strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || (abs(random()) % 3600) || ' seconds')
				FROM ${withEpisode} WHERE ${checkable}
				ON CONFLICT (link_id) DO UPDATE SET stage = 'look', tries = 0, due_at = excluded.due_at WHERE link_checks.state <> 'answered'`,
		).bind(at),
		env.DB.prepare(`DELETE FROM link_check_runs WHERE month < ?`).bind(month),
		env.DB.prepare(`INSERT INTO link_check_runs (month, started_at) VALUES (?, ?) ON CONFLICT (month) DO NOTHING`).bind(month, at),
	]);
	console.log(`[link-check] ${month}: started`);
}

type Due = {
	link_id: string;
	url: string;
	due_at: string;
	state: "ok" | "suspect" | "open";
	stage: "look" | "archive";
	tries: number;
	problem: Problem | null;
	first_seen: string | null;
	archive_url: string | null;
	label: string;
	episode_date: string;
};

/** What a look changes in the link's row. */
export function next(row: Pick<Due, "state" | "first_seen" | "archive_url">, look: Look, now: Date) {
	const at = now.toISOString();
	const found = { problem: look.problem, detail: look.detail, final_url: look.finalUrl };
	if (!look.problem) return { ...found, state: "ok", stage: "look", first_seen: null, archive_url: null, due_at: null };
	const confirmed = row.state === "open" || (row.state === "suspect" && !!row.first_seen && now.getTime() - Date.parse(row.first_seen) >= SECOND_LOOK_MS);
	if (!confirmed) {
		const first = (row.state === "suspect" && row.first_seen) || at;
		return { ...found, state: "suspect", stage: "look", first_seen: first, archive_url: null, due_at: new Date(Date.parse(first) + SECOND_LOOK_MS).toISOString() };
	}
	// A refusal says nothing about the page, so it needs no copy.
	const lookup = look.problem !== "refused" && !row.archive_url;
	return { ...found, state: "open", stage: lookup ? "archive" : "look", first_seen: row.first_seen ?? at, archive_url: row.archive_url, due_at: lookup ? at : null };
}

async function step(env: LinkCheckEnv, row: Due, now: Date): Promise<void> {
	// Claim it for an hour: if this run is stopped halfway, it comes up again.
	const claimed = new Date(now.getTime() + HOUR).toISOString();
	const claim = await env.DB.prepare(`UPDATE link_checks SET due_at = ?, tries = tries + 1 WHERE link_id = ? AND due_at = ?`).bind(claimed, row.link_id, row.due_at).run();
	if (!claim.meta.changes) return;
	const last = row.tries + 1 >= MAX_TRIES;

	if (row.stage === "archive") {
		const copy = await archiveCopy(row.url, row.episode_date, row.problem ?? "dead");
		// No answer: again in an hour, then without a copy.
		if (copy === undefined && !last) return;
		await env.DB.prepare(`UPDATE link_checks SET archive_url = ?, due_at = NULL, stage = 'look', tries = 0 WHERE link_id = ? AND due_at = ?`)
			.bind(copy ?? null, row.link_id, claimed)
			.run();
		return;
	}

	const look = row.tries >= MAX_TRIES ? { problem: "down" as const, detail: "the check never finished", finalUrl: null } : await lookAt(row.url, row.label);
	const to = next(row, look, now);
	// Only if still claimed: an answer given meanwhile wins.
	await env.DB.prepare(
		`UPDATE link_checks SET state = ?, stage = ?, tries = 0, problem = ?, detail = ?, final_url = ?, first_seen = ?, archive_url = ?, checked_at = ?, due_at = ? WHERE link_id = ? AND due_at = ?`,
	)
		.bind(to.state, to.stage, to.problem, to.detail, to.final_url, to.first_seen, to.archive_url, now.toISOString(), to.due_at, row.link_id, claimed)
		.run();
}

/** One run of the cron. Never throws. */
export async function runLinkCheck(env: LinkCheckEnv, now = new Date()): Promise<void> {
	try {
		const month = now.toISOString().slice(0, 7);
		const at = now.toISOString();
		const run = await env.DB.prepare(`SELECT notified_at, notify_after FROM link_check_runs WHERE month = ?`).bind(month).first<{ notified_at: string | null; notify_after: string | null }>();
		if (!run) return await startMonth(env, month, now);

		const due = await env.DB.prepare(
			`SELECT c.link_id, c.url, c.due_at, c.state, c.stage, c.tries, c.problem, c.first_seen, c.archive_url,
				COALESCE((SELECT label FROM ec_links WHERE id = c.link_id), '') AS label,
				COALESCE((SELECT e.published_at FROM ${withEpisode} WHERE l.id = c.link_id LIMIT 1), ?) AS episode_date
			FROM link_checks c WHERE c.due_at <= ? ORDER BY c.due_at LIMIT ?`,
		)
			.bind(at, at, LINKS_PER_RUN)
			.all<Due>();
		if (due.results.length) {
			for (const r of await Promise.allSettled(due.results.map((row) => step(env, row, now)))) if (r.status === "rejected") console.error(`[link-check] a check failed: ${(r.reason as Error).message}`);
			return;
		}
		if (run.notified_at || (run.notify_after && run.notify_after > at)) return;
		if (await env.DB.prepare(`SELECT 1 AS waiting FROM link_checks WHERE due_at IS NOT NULL LIMIT 1`).first()) return;
		await notify(env, month, now);
	} catch (error) {
		console.error(`[link-check] run failed: ${(error as Error).message}`);
	}
}

const links = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "link" : "links"}`;
export function slackText(review: number, refused: number): string {
	const parts = [review && `${links(review)} to review`, refused && `${links(refused)} on sites that refuse automated checks`].filter(Boolean);
	return `Link check: ${parts.join(", and ")}. <${SITE}${LINK_CHECK_PATH}|Open the list>`;
}

/** The month's one message, once every link has been checked. None when nothing is open. */
async function notify(env: LinkCheckEnv, month: string, now: Date): Promise<void> {
	const open = await listLinks(env, "open");
	const refused = open.filter((l) => l.problem === "refused").length;
	if (open.length) {
		// Claim the hour first, so that two runs can't both send it, and a failed message is sent again.
		const at = now.toISOString();
		const claim = await env.DB.prepare(`UPDATE link_check_runs SET notify_after = ? WHERE month = ? AND notified_at IS NULL AND (notify_after IS NULL OR notify_after <= ?)`)
			.bind(new Date(now.getTime() + HOUR).toISOString(), month, at)
			.run();
		if (!claim.meta.changes) return;
		if (!env.STICKER_SLACK_WEBHOOK_URL) return console.error("[link-check] no Slack message, STICKER_SLACK_WEBHOOK_URL is not set");
		const res = await fetch(env.STICKER_SLACK_WEBHOOK_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: slackText(open.length - refused, refused) }),
			signal: AbortSignal.timeout(8000),
		}).catch((error: Error) => error);
		if (res instanceof Error) return console.error(`[link-check] Slack message failed: ${res.name}`);
		await res.body?.cancel();
		if (!res.ok) return console.error(`[link-check] Slack answered HTTP ${res.status}`);
	}
	await env.DB.prepare(`UPDATE link_check_runs SET notified_at = ? WHERE month = ?`).bind(now.toISOString(), month).run();
	console.log(`[link-check] ${month}: finished, ${open.length} open`);
}

// ---------------------------------------------------------------------------
// The review page

export type Answer = "archive" | "text" | "address" | "fine";
export type ReviewLink = {
	link_id: string;
	label: string;
	url: string;
	problem: Problem;
	detail: string | null;
	final_url: string | null;
	archive_url: string | null;
	answer: Answer | null;
	/** The address given, when the answer was a new one. */
	new_url: string | null;
	episode_number: number | null;
	episode_title: string;
	/** Saved in the admin but not published: the page leaves such a link alone. */
	pending: 0 | 1;
};

const pendingSql = (l: string) => `(${l}.draft_revision_id IS NOT NULL AND ${l}.draft_revision_id IS NOT ${l}.live_revision_id)`;

/**
 * The links waiting for an answer, or those answered since the month began. An
 * open link edited, unpublished or deleted in the admin since the check isn't
 * listed: what was found no longer applies.
 */
export async function listLinks(env: LinkCheckEnv, state: "open" | "answered"): Promise<ReviewLink[]> {
	const { results } = await env.DB.prepare(
		`SELECT c.link_id, l.label, c.url, c.problem, c.detail, c.final_url, c.archive_url, c.answer, c.new_url,
			e.episode_number, e.title AS episode_title, ${pendingSql("l")} AS pending
		FROM link_checks c CROSS JOIN ${withEpisode}
		WHERE l.id = c.link_id AND c.state = ? AND ${state === "open" ? `l.url = c.url AND ${checkable}` : `l.deleted_at IS NULL AND c.answered_at >= (SELECT MAX(started_at) FROM link_check_runs)`}
		GROUP BY c.link_id
		ORDER BY ${state === "open" ? "" : "c.answered_at DESC, "}e.published_at DESC, l.position, c.link_id`,
	)
		.bind(state)
		.all<ReviewLink>();
	return results;
}

export type Progress = { waiting: number; finished: boolean; started: boolean };
/** How far this month's check is. */
export async function progress(env: LinkCheckEnv): Promise<Progress> {
	const row = await env.DB.prepare(
		`SELECT (SELECT COUNT(*) FROM link_checks WHERE due_at IS NOT NULL) AS waiting, (SELECT COUNT(*) FROM link_check_runs) AS runs`,
	).first<{ waiting: number; runs: number }>();
	return { waiting: row?.waiting ?? 0, started: !!row?.runs, finished: !!row?.runs && !row.waiting };
}

/** A web address as typed, tidied; null when it isn't one. */
export function webAddress(value: string): string | null {
	try {
		const u = new URL(value.trim());
		return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.toString() : null;
	} catch {
		return null;
	}
}

/**
 * Records an answer and changes the links to match, in one transaction. Only
 * links that are open, unchanged since the check and with nothing unpublished
 * waiting in the admin are touched, and only their address, status, archived
 * copy and check date. Written by SQL like the episode columns (0002, fourth
 * exception), but with the version and updated date moved on, since this is an
 * edit: a form left open in the admin then can't save over it. Returns how
 * many were answered.
 */
export async function answerLinks(env: LinkCheckEnv, ids: string[], answer: Answer, newUrl: string | null = null, now = new Date()): Promise<number> {
	if (!ids.length || (answer === "address") !== !!newUrl) return 0;
	const at = now.toISOString();
	const list = JSON.stringify(ids);
	const quiet = answer === "fine" ? new Date(now.getTime() + QUIET_MS).toISOString() : null;
	const statements = [
		env.DB.prepare(
			`UPDATE link_checks SET state = 'answered', stage = 'look', tries = 0, due_at = NULL, answer = ?, answered_at = ?, quiet_until = ?, new_url = ?,
				before = (SELECT json_object('last_status', l.last_status, 'archive_url', l.archive_url, 'last_checked', l.last_checked) FROM ec_links l WHERE l.id = link_checks.link_id)
			WHERE state = 'open' AND link_id IN (SELECT value FROM json_each(?)) ${answer === "archive" ? "AND archive_url IS NOT NULL" : ""}
				AND EXISTS (SELECT 1 FROM ec_links l WHERE l.id = link_checks.link_id AND l.url = link_checks.url AND l.deleted_at IS NULL AND NOT ${pendingSql("l")})`,
		).bind(answer, at, quiet, newUrl, list),
	];
	if (answer !== "fine")
		statements.push(
			env.DB.prepare(
				`UPDATE ec_links SET url = COALESCE(c.new_url, ec_links.url),
					last_status = CASE WHEN c.answer = 'address' THEN NULL WHEN c.problem = 'hijacked' THEN 'hijacked' ELSE 'dead' END,
					archive_url = CASE WHEN c.answer = 'archive' THEN c.archive_url END,
					last_checked = c.checked_at, version = ec_links.version + 1, updated_at = ?
				FROM link_checks c
				WHERE c.link_id = ec_links.id AND c.state = 'answered' AND c.answered_at = ? AND c.link_id IN (SELECT value FROM json_each(?))`,
			).bind(at, at, list),
		);
	const [answered] = await env.DB.batch(statements);
	return answered.meta.changes ?? 0;
}

/** Takes an answer back: the link gets what it had, and is open again. False if it was edited since. */
export async function undoAnswer(env: LinkCheckEnv, id: string, now = new Date()): Promise<boolean> {
	const at = now.toISOString();
	const unchanged = `EXISTS (SELECT 1 FROM ec_links l WHERE l.id = link_checks.link_id AND l.url = COALESCE(link_checks.new_url, link_checks.url) AND l.deleted_at IS NULL AND NOT ${pendingSql("l")}
		AND (link_checks.answer = 'fine' OR l.updated_at = link_checks.answered_at))`;
	const [, reopened] = await env.DB.batch([
		env.DB.prepare(
			`UPDATE ec_links SET url = c.url, last_status = json_extract(c.before, '$.last_status'), archive_url = json_extract(c.before, '$.archive_url'),
				last_checked = json_extract(c.before, '$.last_checked'), version = ec_links.version + 1, updated_at = ?
			FROM (SELECT * FROM link_checks WHERE link_id = ? AND state = 'answered' AND answer <> 'fine' AND ${unchanged}) c
			WHERE c.link_id = ec_links.id`,
		).bind(at, id),
		// After the first statement a changed link has a new updated date, so look for that one.
		env.DB.prepare(
			`UPDATE link_checks SET state = 'open', answer = NULL, answered_at = NULL, quiet_until = NULL, new_url = NULL, before = NULL
			WHERE link_id = ? AND state = 'answered' AND (answer = 'fine' OR EXISTS (SELECT 1 FROM ec_links l WHERE l.id = link_checks.link_id AND l.url = link_checks.url AND l.updated_at = ?))`,
		).bind(id, at),
	]);
	return (reopened.meta.changes ?? 0) > 0;
}

/** For the page: refused links by site, most first; the rest, clear-cut ones first. */
export function group(open: ReviewLink[]) {
	const refused = new Map<string, ReviewLink[]>();
	for (const l of open) if (l.problem === "refused") refused.set(site(l.url), [...(refused.get(site(l.url)) ?? []), l]);
	const clear = open.filter((l) => l.problem === "dead" && l.archive_url && !l.pending);
	return {
		clear,
		other: open.filter((l) => l.problem !== "refused" && !clear.includes(l)),
		refused: [...refused].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])),
	};
}
