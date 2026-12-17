import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { TURNSTILE_ACTION, verifyTurnstile, type FormEnv } from "../src/utils/topic-submissions.ts";

const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));

/** verifyTurnstile, with siteverify answering `result`. */
const check = (result: object, env: object = {}, token = "token") => {
	globalThis.fetch = (async () => Response.json(result)) as typeof fetch;
	return verifyTurnstile({ TURNSTILE_SECRET_KEY: "s", TURNSTILE_HOSTNAME: "analyticshour.io", FORM_WEBHOOK_TEST: "false", ...env } as FormEnv, token, null);
};
const good = { success: true, hostname: "analyticshour.io", action: TURNSTILE_ACTION };

test("a token solved by our form on our site passes", async () => {
	assert.equal(await check(good), "ok");
});

test("a token from another site or another form is refused", async () => {
	assert.equal(await check({ ...good, hostname: "evil.example" }), "failed");
	assert.equal(await check({ ...good, hostname: "www.analyticshour.io.evil.example" }), "failed");
	assert.equal(await check({ ...good, hostname: undefined }), "failed");
	assert.equal(await check({ ...good, action: "login" }), "failed");
	assert.equal(await check({ ...good, action: undefined }), "failed");
	assert.equal(await check({ success: false, "error-codes": ["timeout-or-duplicate"] }), "failed");
	assert.equal(await check(good, {}, ""), "failed");
});

test("with a real key and no hostname set, nothing passes", async () => {
	assert.equal(await check(good, { TURNSTILE_HOSTNAME: undefined }), "unavailable");
	assert.equal(await check(good, { TURNSTILE_HOSTNAME: " , " }), "unavailable");
});

test("each host in the list is accepted, and only those", async () => {
	const env = { TURNSTILE_HOSTNAME: "analyticshour.io, aph-site-production.analytics-power-hour.workers.dev" };
	assert.equal(await check(good, env), "ok");
	assert.equal(await check({ ...good, hostname: "aph-site-production.analytics-power-hour.workers.dev" }, env), "ok");
	assert.equal(await check({ ...good, hostname: "aph-site-staging.analytics-power-hour.workers.dev" }, env), "failed");
	assert.equal(await check({ ...good, hostname: "analyticshour.io, aph-site-production.analytics-power-hour.workers.dev" }, env), "failed");
	assert.equal(await check({ ...good, hostname: "" }, env), "failed");
});

// What siteverify answers for Cloudflare's always-pass secret.
const testKey = { success: true, hostname: "example.com", metadata: { result_with_testing_key: true } };

test("test keys pass only while submissions are tests", async () => {
	assert.equal(await check(testKey, { FORM_WEBHOOK_TEST: "true", TURNSTILE_HOSTNAME: undefined }), "ok");
	assert.equal(await check(testKey, { FORM_WEBHOOK_TEST: "true" }), "ok");
	assert.equal(await check(testKey), "unavailable");
});

test("a token solved for one form is refused by the other", async () => {
	const forSticker = (result: object) => {
		globalThis.fetch = (async () => Response.json(result)) as typeof fetch;
		return verifyTurnstile({ TURNSTILE_SECRET_KEY: "s", TURNSTILE_HOSTNAME: "analyticshour.io", FORM_WEBHOOK_TEST: "false" } as FormEnv, "token", null, "request-a-sticker");
	};
	assert.equal(await forSticker({ ...good, action: "request-a-sticker" }), "ok");
	assert.equal(await forSticker(good), "failed");
	assert.equal(await check({ ...good, action: "request-a-sticker" }), "failed");
});
