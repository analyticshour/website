// Request a Sticker form (#75; docs/decisions/README.md, section Request a Sticker).
//
// Each request is saved in D1 (sticker_requests, created by
// schema/2026-12-17-create-sticker-requests.sh). Then a Slack message says only
// that a request came in, with a link to the list at /sticker-requests/:
// nothing from the request goes to Slack. Requests hold home addresses. They
// are kept until someone asks for theirs to be deleted; an admin deletes it
// from the list.
//
// Nothing here logs a request's contents: logs carry the request ID, HTTP
// statuses and error names only.
import type { FormEnv } from "./topic-submissions";

export const LIMITS = {
	name: 200,
	email: 320,
	address: 1000,
} as const;

/** How many of one kind someone may ask for. At least one sticker in all. */
export const MAX_PER_KIND = 5;

/** The kinds of sticker, as the Google Form offered them. `column` is in sticker_requests. */
export const STICKER_KINDS = [
	{ field: "podcastStickers", column: "podcast_stickers", label: "Podcast stickers", short: "Podcast", size: '5 cm × 5 cm (2" × 2")', initial: "1" },
	{
		field: "analystStickers",
		column: "analyst_stickers",
		label: "Quintessential Analyst stickers",
		short: "Quintessential Analyst",
		size: '3.4 cm × 3.8 cm (1.34" × 1.5")',
		help: "This is the single most persistent way to make Tim uncomfortable. To what extent would you like to be a part of that?",
		initial: "0",
	},
] as const;
type KindField = (typeof STICKER_KINDS)[number]["field"];

/** The widget's data-action; Turnstile reports it back with the token. */
export const STICKER_TURNSTILE_ACTION = "request-a-sticker";

/** The form's own page, and the admins' list of requests. */
export const STICKER_FORM_PATH = "/request-a-sticker/";
export const STICKER_THANKS_PATH = "/request-a-sticker/thanks/";
export const STICKER_LIST_PATH = "/sticker-requests/";

const SLACK_TIMEOUT_MS = 8000;

export interface StickerEnv extends FormEnv {
	/** Slack incoming webhook. A Worker secret: the address is itself the credential. */
	STICKER_SLACK_WEBHOOK_URL?: string;
}

export interface StickerFields {
	name: string;
	email: string;
	address: string;
	/** As typed: a whole number from 0 to MAX_PER_KIND once checked. */
	podcastStickers: string;
	analystStickers: string;
}

export interface StickerRequestRow {
	id: string;
	name: string;
	email: string;
	address: string;
	podcast_stickers: number;
	analyst_stickers: number;
	submitted_at: string;
	test: 0 | 1;
	sent_at: string | null;
}

/** `stickers`: a problem with the quantities, which are checked together. */
export type StickerErrors = Partial<Record<keyof StickerFields | "stickers", string>>;

// The topic form's email pattern, so both forms accept the same addresses.
const EMAIL =
	/^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

function text(form: FormData, key: string): string {
	const value = form.get(key);
	return typeof value === "string" ? value.trim() : "";
}

export function readStickerFields(form: FormData): StickerFields {
	return {
		name: text(form, "name"),
		email: text(form, "email"),
		// Line breaks kept, as typed: it goes on the envelope as it is. Windows
		// line endings become \n; trailing spaces on each line go.
		address: text(form, "address")
			.replace(/\r\n?/g, "\n")
			.split("\n")
			.map((line) => line.trimEnd())
			.join("\n"),
		// An empty box counts as none.
		podcastStickers: text(form, "podcastStickers") || "0",
		analystStickers: text(form, "analystStickers") || "0",
	};
}

/** A quantity as a number, or null unless it is a whole number from 0 to MAX_PER_KIND. */
export function quantity(value: string): number | null {
	if (!/^\d{1,2}$/.test(value)) return null;
	const n = Number(value);
	return n <= MAX_PER_KIND ? n : null;
}

/** The checked quantities of each kind. Only after validateSticker found no error. */
export const quantities = (fields: StickerFields) =>
	Object.fromEntries(STICKER_KINDS.map((k) => [k.field, quantity(fields[k.field]) ?? 0])) as Record<KindField, number>;

export function validateSticker(fields: StickerFields): StickerErrors {
	const errors: StickerErrors = {};
	if (!fields.name) errors.name = "Please enter your name.";
	else if (fields.name.length > LIMITS.name) errors.name = `Please keep your name to ${LIMITS.name} characters or fewer.`;
	if (!fields.email) errors.email = "Please enter your email address.";
	else if (fields.email.length > LIMITS.email || !EMAIL.test(fields.email)) errors.email = "Please enter a valid email address.";
	if (!fields.address) errors.address = "Please enter your mailing address.";
	else if (fields.address.length > LIMITS.address)
		errors.address = `Please keep the address to ${LIMITS.address.toLocaleString("en-US")} characters or fewer.`;
	else if (!fields.address.includes("\n")) errors.address = "Please put the address on separate lines, as it goes on an envelope.";
	const counts = STICKER_KINDS.map((k) => quantity(fields[k.field]));
	if (counts.some((n) => n === null)) errors.stickers = `Please choose from 0 to ${MAX_PER_KIND} of each kind.`;
	else if (counts.every((n) => n === 0)) errors.stickers = "Please choose at least one sticker.";
	return errors;
}

/** Test requests: everywhere but production after launch (FORM_WEBHOOK_TEST, as for the topic form). */
const isTest = (env: StickerEnv) => env.FORM_WEBHOOK_TEST !== "false";

/** Saves a new request. Returns its ID. */
export async function saveStickerRequest(env: StickerEnv, fields: StickerFields, now = new Date()): Promise<string> {
	const id = crypto.randomUUID();
	const n = quantities(fields);
	await env.DB.prepare(
		`INSERT INTO sticker_requests (id, name, email, address, podcast_stickers, analyst_stickers, submitted_at, test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
	)
		.bind(id, fields.name, fields.email, fields.address, n.podcastStickers, n.analystStickers, now.toISOString(), isTest(env) ? 1 : 0)
		.run();
	return id;
}

/**
 * The Slack message: that a request came in, and where the list is. Nothing
 * from the request. A test request says so.
 */
export function slackMessage(listUrl: string, test: boolean): string {
	return JSON.stringify({ text: `${test ? "[test] " : ""}New sticker request: <${listUrl}|open the list>` });
}

/** Tells Slack a request came in. Never throws: the request is saved either way. */
export async function notifySlack(env: StickerEnv, id: string, listUrl: string): Promise<void> {
	if (!env.STICKER_SLACK_WEBHOOK_URL) {
		console.error(`[request-a-sticker] ${id}: no Slack message, STICKER_SLACK_WEBHOOK_URL is not set`);
		return;
	}
	try {
		const res = await fetch(env.STICKER_SLACK_WEBHOOK_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: slackMessage(listUrl, isTest(env)),
			signal: AbortSignal.timeout(SLACK_TIMEOUT_MS),
		});
		await res.body?.cancel();
		if (!res.ok) console.error(`[request-a-sticker] ${id}: Slack answered HTTP ${res.status}`);
	} catch (error) {
		console.error(`[request-a-sticker] ${id}: Slack message failed: ${(error as Error).name}`);
	}
}

/** Every request, newest first. Only for the admins' list. */
export async function listStickerRequests(env: StickerEnv): Promise<StickerRequestRow[]> {
	const { results } = await env.DB.prepare(`SELECT * FROM sticker_requests ORDER BY submitted_at DESC`).all<StickerRequestRow>();
	return results;
}

/** What the list shows (?show=): only requests not sent (the default), only those sent, or every one. */
export const STICKER_VIEWS = ["unsent", "sent", "all"] as const;
export type StickerView = (typeof STICKER_VIEWS)[number];

/** The view asked for; anything else is those not sent. */
export const stickerView = (value: unknown): StickerView => STICKER_VIEWS.find((v) => v === value) ?? "unsent";

export const inStickerView = (view: StickerView, request: Pick<StickerRequestRow, "sent_at">) =>
	view === "all" || (view === "sent") === Boolean(request.sent_at);

/** Deletes one request for good (on request of the person who sent it). True if there was one. */
export async function deleteStickerRequest(env: StickerEnv, id: string): Promise<boolean> {
	const { meta } = await env.DB.prepare(`DELETE FROM sticker_requests WHERE id = ?`).bind(id).run();
	return (meta.changes ?? 0) > 0;
}

/** Marks a request sent, or not sent again. True if there was one. */
export async function markStickerRequestSent(env: StickerEnv, id: string, sent: boolean, now = new Date()): Promise<boolean> {
	const { meta } = await env.DB.prepare(`UPDATE sticker_requests SET sent_at = ? WHERE id = ?`)
		.bind(sent ? now.toISOString() : null, id)
		.run();
	return (meta.changes ?? 0) > 0;
}

/** Who may see and change the list: EmDash admins only (role 50, @emdash-cms/auth's Role.ADMIN). */
export const ADMIN_ROLE = 50;
export const canSeeStickerRequests = (user: { role?: number } | null | undefined) => typeof user?.role === "number" && user.role >= ADMIN_ROLE;

/**
 * A POST to the list must come from the site's own pages: the session cookie
 * alone would let another site's form delete a request.
 */
export function sameOrigin(request: Request, here: URL): boolean {
	const origin = request.headers.get("Origin");
	if (origin) return origin === here.origin;
	const site = request.headers.get("Sec-Fetch-Site");
	return site === "same-origin";
}
