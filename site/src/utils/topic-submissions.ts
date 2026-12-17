// Propose a Topic form (#51; docs/decisions/README.md, section Propose a Topic).
//
// Each submission is saved in D1 (topic_submissions, created by
// schema/2026-12-14-create-topic-submissions.sh), then posted to the Topic
// Manager's webhook, signed with FORM_WEBHOOK_SECRET. A submission that isn't
// delivered stays pending and the Worker's cron retries it (worker.ts), so an
// outage there delays a submission instead of losing it. The Topic Manager
// treats a repeated submissionId as a duplicate, so sending twice is safe.
// Submissions are kept indefinitely (decided Dec 14): nothing here deletes them.
//
// Nothing here logs a submission's contents: logs carry the submission ID,
// HTTP statuses and error names only.

/** Field limits: the Topic Manager's own (its webhook answers 400 beyond them). */
export const LIMITS = {
	name: 200,
	email: 320,
	topic: 500,
	description: 20000,
	possibleGuests: 2000,
} as const;

const SEND_TIMEOUT_MS = 8000;
const RETRY_BATCH = 20;
const MAX_BACKOFF_MINUTES = 6 * 60;

export interface FormEnv {
	DB: D1Database;
	TOPIC_MANAGER_URL?: string;
	FORM_WEBHOOK_SECRET?: string;
	/** "false" sends real submissions. Anything else, or unset, sends test: true. */
	FORM_WEBHOOK_TEST?: string;
	TURNSTILE_SECRET_KEY?: string;
	/**
	 * The hosts our real Turnstile widget runs on, separated by commas. Needed with
	 * a real secret key; unused with a test key.
	 */
	TURNSTILE_HOSTNAME?: string;
}

/** The widget's data-action; Turnstile reports it back with the token. */
export const TURNSTILE_ACTION = "propose-a-topic";

export interface TopicFields {
	name: string;
	email: string;
	topic: string;
	description: string;
	possibleGuests: string;
}

export interface TopicSubmissionRow {
	id: string;
	name: string;
	email: string;
	topic: string;
	description: string;
	possible_guests: string | null;
	submitted_at: string;
	test: 0 | 1;
	status: "pending" | "delivered" | "rejected";
	attempts: number;
	next_attempt_at: string;
	last_error: string | null;
	delivered_at: string | null;
}

export type FieldErrors = Partial<Record<keyof TopicFields, string>>;

// The same pattern as the Topic Manager's email check (zod's default), so an
// address accepted here isn't refused there.
const EMAIL =
	/^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;

function text(form: FormData, key: string): string {
	const value = form.get(key);
	return typeof value === "string" ? value.trim() : "";
}

export function readFields(form: FormData): TopicFields {
	return {
		name: text(form, "name"),
		email: text(form, "email"),
		topic: text(form, "topic"),
		description: text(form, "description"),
		possibleGuests: text(form, "possibleGuests"),
	};
}

export function validate(fields: TopicFields): FieldErrors {
	const errors: FieldErrors = {};
	if (!fields.name) errors.name = "Please enter your name.";
	else if (fields.name.length > LIMITS.name) errors.name = `Please keep your name to ${LIMITS.name} characters or fewer.`;
	if (!fields.email) errors.email = "Please enter your email address.";
	else if (fields.email.length > LIMITS.email || !EMAIL.test(fields.email))
		errors.email = "Please enter a valid email address.";
	if (!fields.topic) errors.topic = "Please enter a topic.";
	else if (fields.topic.length > LIMITS.topic) errors.topic = `Please keep the topic to ${LIMITS.topic} characters or fewer.`;
	if (!fields.description) errors.description = "Please describe the topic.";
	else if (fields.description.length > LIMITS.description)
		errors.description = `Please keep the description to ${LIMITS.description.toLocaleString("en-US")} characters or fewer.`;
	if (fields.possibleGuests.length > LIMITS.possibleGuests)
		errors.possibleGuests = `Please keep this to ${LIMITS.possibleGuests.toLocaleString("en-US")} characters or fewer.`;
	return errors;
}

/**
 * Cloudflare Turnstile server-side check. "failed": missing or refused token, or
 * one solved on another site or for another form. "unavailable": our keys aren't
 * set up right, or siteverify can't be reached.
 *
 * Cloudflare's test keys answer with a made-up hostname and say so
 * (result_with_testing_key); a real secret key never does. They are accepted only
 * while submissions are tests too, so launching without the real keys shows.
 *
 * `action` is the form's widget data-action: a token solved for one form isn't
 * accepted by another. Also the tag its log lines carry.
 */
export async function verifyTurnstile(
	env: FormEnv,
	token: string,
	ip: string | null,
	action: string = TURNSTILE_ACTION,
): Promise<"ok" | "failed" | "unavailable"> {
	const tag = action === TURNSTILE_ACTION ? "[topic-form]" : `[${action}]`;
	if (!env.TURNSTILE_SECRET_KEY) {
		console.error(`${tag} TURNSTILE_SECRET_KEY is not set`);
		return "unavailable";
	}
	if (!token) return "failed";
	const body = new FormData();
	body.append("secret", env.TURNSTILE_SECRET_KEY);
	body.append("response", token);
	if (ip) body.append("remoteip", ip);
	try {
		const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
			method: "POST",
			body,
			signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
		});
		if (!res.ok) {
			console.error(`${tag} Turnstile siteverify answered HTTP ${res.status}`);
			return "unavailable";
		}
		const result = (await res.json()) as {
			success?: boolean;
			"error-codes"?: string[];
			hostname?: string;
			action?: string;
			metadata?: { result_with_testing_key?: boolean };
		};
		if (result.success === true) {
			if (result.metadata?.result_with_testing_key === true) {
				if (isTest(env)) return "ok";
				console.error(`${tag} TURNSTILE_SECRET_KEY is a test key, but submissions are real`);
				return "unavailable";
			}
			const hosts = (env.TURNSTILE_HOSTNAME ?? "")
				.split(",")
				.map((h) => h.trim())
				.filter(Boolean);
			if (hosts.length === 0) {
				console.error(`${tag} TURNSTILE_HOSTNAME is not set`);
				return "unavailable";
			}
			const ourHost = result.hostname !== undefined && hosts.includes(result.hostname);
			if (ourHost && result.action === action) return "ok";
			console.warn(`${tag} Turnstile token refused: wrong ${ourHost ? "action" : "hostname"}`);
			return "failed";
		}
		const codes = result["error-codes"] ?? [];
		// Our configuration or Cloudflare's side, not the visitor.
		if (codes.some((c) => ["missing-input-secret", "invalid-input-secret", "internal-error"].includes(c))) {
			console.error(`${tag} Turnstile siteverify: ${codes.join(",")}`);
			return "unavailable";
		}
		console.warn(`${tag} Turnstile refused: ${codes.join(",")}`);
		return "failed";
	} catch (error) {
		console.error(`${tag} Turnstile siteverify failed: ${(error as Error).name}`);
		return "unavailable";
	}
}

function isTest(env: FormEnv): boolean {
	return env.FORM_WEBHOOK_TEST !== "false";
}

/** Saves a new submission as pending, due now. Returns its ID. */
export async function saveSubmission(env: FormEnv, fields: TopicFields, now = new Date()): Promise<string> {
	const id = crypto.randomUUID();
	const at = now.toISOString();
	await env.DB.prepare(
		`INSERT INTO topic_submissions
			(id, name, email, topic, description, possible_guests, submitted_at, test, status, attempts, next_attempt_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
	)
		.bind(id, fields.name, fields.email, fields.topic, fields.description, fields.possibleGuests || null, at, isTest(env) ? 1 : 0, at)
		.run();
	return id;
}

function backoffMinutes(attempts: number): number {
	return Math.min(2 ** Math.min(Math.max(attempts - 1, 0), 16), MAX_BACKOFF_MINUTES);
}

async function hmacHex(secret: string, message: string): Promise<string> {
	const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
		"sign",
	]);
	const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
	return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The webhook body: the fields the Topic Manager expects, nothing else. */
export function webhookBody(row: TopicSubmissionRow): string {
	return JSON.stringify({
		name: row.name,
		email: row.email,
		topic: row.topic,
		description: row.description,
		...(row.possible_guests ? { possibleGuests: row.possible_guests } : {}),
		submissionId: row.id,
		submittedAt: row.submitted_at,
		test: row.test === 1,
	});
}

type Outcome = "delivered" | "rejected" | "retry" | "skipped";

/**
 * Claims a due pending submission (so the cron and the form don't both send
 * it at once), posts it, and records the result. "skipped": not due, not
 * pending, or claimed by another run.
 */
export async function deliver(env: FormEnv, id: string, now = new Date()): Promise<Outcome> {
	if (!env.TOPIC_MANAGER_URL || !env.FORM_WEBHOOK_SECRET) {
		console.error(`[topic-form] ${id} not sent: TOPIC_MANAGER_URL or FORM_WEBHOOK_SECRET is not set`);
		return "skipped";
	}
	const at = now.toISOString();
	// Claim: push next_attempt_at forward before sending. If the send never
	// records a result (the Worker is stopped), the row is due again then.
	const claim = await env.DB.prepare(
		`UPDATE topic_submissions
			SET attempts = attempts + 1,
				next_attempt_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?, '+' || min(1 << min(attempts, 16), ?) || ' minutes')
			WHERE id = ? AND status = 'pending' AND next_attempt_at <= ?
			RETURNING *`,
	)
		.bind(at, MAX_BACKOFF_MINUTES, id, at)
		.first<TopicSubmissionRow>();
	if (!claim) return "skipped";

	const body = webhookBody(claim);
	// Signed at send time, not at the start of a cron run (the Topic Manager allows 5 minutes).
	const timestamp = String(Math.floor(Date.now() / 1000));
	let status = 0;
	let error: string | null = null;
	try {
		const signature = await hmacHex(env.FORM_WEBHOOK_SECRET, `${timestamp}.${body}`);
		const res = await fetch(new URL("/api/webhooks/form", env.TOPIC_MANAGER_URL), {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-form-timestamp": timestamp,
				"x-form-signature": `sha256=${signature}`,
			},
			body,
			signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
		});
		status = res.status;
		await res.body?.cancel();
	} catch (e) {
		error = (e as Error).name || "Error";
	}

	if (status === 200 || status === 201) {
		await env.DB.prepare(
			`UPDATE topic_submissions SET status = 'delivered', delivered_at = ?, last_error = NULL WHERE id = ?`,
		)
			.bind(new Date().toISOString(), id)
			.run();
		return "delivered";
	}
	if (status === 400) {
		// The body itself was refused: sending it again won't change that.
		// Kept, not deleted, so it can be looked at.
		console.error(`[topic-form] ${id} refused by the Topic Manager (HTTP 400); kept as rejected`);
		await env.DB.prepare(`UPDATE topic_submissions SET status = 'rejected', last_error = 'HTTP 400' WHERE id = ?`)
			.bind(id)
			.run();
		return "rejected";
	}
	const reason = error ?? `HTTP ${status}`;
	console.error(
		`[topic-form] ${id} not delivered (${reason}), attempt ${claim.attempts}; next try in ${backoffMinutes(claim.attempts)} min`,
	);
	await env.DB.prepare(`UPDATE topic_submissions SET last_error = ? WHERE id = ?`).bind(reason, id).run();
	return "retry";
}

/** Cron: retries due pending submissions, a batch per run. */
export async function retryPendingSubmissions(env: FormEnv, now = new Date()): Promise<void> {
	try {
		const due = await env.DB.prepare(
			`SELECT id FROM topic_submissions WHERE status = 'pending' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?`,
		)
			.bind(now.toISOString(), RETRY_BATCH)
			.all<{ id: string }>();
		for (const { id } of due.results) {
			try {
				await deliver(env, id, now);
			} catch (error) {
				console.error(`[topic-form] ${id} retry failed: ${(error as Error).message}`);
			}
		}
	} catch (error) {
		console.error(`[topic-form] retry run failed: ${(error as Error).message}`);
	}
}
