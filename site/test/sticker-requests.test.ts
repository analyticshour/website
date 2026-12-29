import assert from "node:assert/strict";
import { test } from "node:test";
import {
	canSeeStickerRequests,
	inStickerView,
	LIMITS,
	quantities,
	quantity,
	readStickerFields,
	sameOrigin,
	slackMessage,
	STICKER_TURNSTILE_ACTION,
	stickerView,
	validateSticker,
} from "../src/utils/sticker-requests.ts";
import { TURNSTILE_ACTION } from "../src/utils/topic-submissions.ts";
import { currentHref, STICKER_FORM } from "../src/utils/links.ts";

const form = (fields: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(fields)) f.append(k, v);
	return f;
};
const ok = {
	name: "Ada Lovelace",
	email: "ada@example.com",
	address: "Ada Lovelace\n12 St James's Square\nLondon SW1Y 4JH\nUnited Kingdom",
	podcastStickers: "2",
	analystStickers: "0",
};

test("a complete request passes, with its line breaks kept", () => {
	const fields = readStickerFields(form({ ...ok, address: "  Ada Lovelace  \r\n12 St James's Square \r\nLondon\r\n" }));
	assert.equal(fields.address, "Ada Lovelace\n12 St James's Square\nLondon");
	assert.deepEqual(validateSticker(fields), {});
	assert.deepEqual(validateSticker(readStickerFields(form(ok))), {});
});

test("missing, too long or one-line fields are refused", () => {
	const errors = validateSticker(readStickerFields(form({ name: "", email: "not an email", address: "", podcastStickers: "0" })));
	assert.deepEqual(Object.keys(errors).sort(), ["address", "email", "name", "stickers"]);
	assert.ok(validateSticker({ ...ok, name: "x".repeat(LIMITS.name + 1) }).name);
	assert.ok(validateSticker({ ...ok, address: `a\n${"x".repeat(LIMITS.address)}` }).address);
	assert.ok(validateSticker({ ...ok, address: "Ada Lovelace, 12 St James's Square, London" }).address);
});

test("0 to 5 of each kind, at least one in all", () => {
	assert.deepEqual(quantities(readStickerFields(form(ok))), { podcastStickers: 2, analystStickers: 0 });
	assert.deepEqual(quantities(readStickerFields(form({ ...ok, podcastStickers: "", analystStickers: "5" }))), { podcastStickers: 0, analystStickers: 5 });
	for (const fine of ["0", "1", "5", "05"]) assert.equal(quantity(fine) === null, false, fine);
	for (const bad of ["6", "-1", "1.5", "1e1", "two", " ", "100"]) assert.equal(quantity(bad), null, bad);
	assert.equal(validateSticker({ ...ok, podcastStickers: "0", analystStickers: "0" }).stickers, "Please choose at least one sticker.");
	assert.ok(validateSticker({ ...ok, podcastStickers: "6" }).stickers);
	assert.ok(validateSticker({ ...ok, analystStickers: "1.5" }).stickers);
	assert.equal(validateSticker({ ...ok, podcastStickers: "0", analystStickers: "1" }).stickers, undefined);
	// Missing from the post (an old page, a script): none of that kind.
	const { analystStickers: _, ...noAnalyst } = ok;
	assert.deepEqual(validateSticker(readStickerFields(form(noAnalyst))), {});
});

test("the Slack message carries nothing from the request", () => {
	const text = slackMessage("https://analyticshour.io/sticker-requests/", false);
	assert.equal(JSON.parse(text).text, "New sticker request: <https://analyticshour.io/sticker-requests/|open the list>");
	for (const v of [ok.name, ok.email, "London"]) assert.ok(!text.includes(v));
	assert.ok(JSON.parse(slackMessage("https://x/sticker-requests/", true)).text.startsWith("[test] "));
});

test("only admins see the list", () => {
	assert.equal(canSeeStickerRequests({ role: 50 }), true);
	assert.equal(canSeeStickerRequests({ role: 40 }), false);
	assert.equal(canSeeStickerRequests({}), false);
	assert.equal(canSeeStickerRequests(null), false);
	assert.equal(canSeeStickerRequests(undefined), false);
});

test("changes to the list come only from the site's own pages", () => {
	const here = new URL("https://analyticshour.io/sticker-requests/");
	const req = (headers: Record<string, string>) => new Request(here, { method: "POST", headers });
	assert.equal(sameOrigin(req({ Origin: "https://analyticshour.io" }), here), true);
	assert.equal(sameOrigin(req({ Origin: "https://evil.example" }), here), false);
	assert.equal(sameOrigin(req({ Origin: "null" }), here), false);
	assert.equal(sameOrigin(req({ "Sec-Fetch-Site": "same-origin" }), here), true);
	assert.equal(sameOrigin(req({ "Sec-Fetch-Site": "cross-site" }), here), false);
	assert.equal(sameOrigin(req({}), here), false);
});

test("the two forms have their own Turnstile actions", () => {
	assert.notEqual(STICKER_TURNSTILE_ACTION, TURNSTILE_ACTION);
});

test("links to the old Google Form go to the site's form, and nothing else changes", () => {
	const old = "https://docs.google.com/forms/d/e/1FAIpQLSfL5KVqtT_qhTeePqIgDhaDSf-8ovzf6a2v6usblF8xgAnmpw/viewform";
	assert.equal(STICKER_FORM, "/request-a-sticker/");
	assert.equal(currentHref(old), STICKER_FORM);
	assert.equal(currentHref(`${old}?usp=sf_link`), STICKER_FORM);
	assert.equal(currentHref("http://docs.google.com/forms/d/e/1FAIpQLSfL5KVqtT_qhTeePqIgDhaDSf-8ovzf6a2v6usblF8xgAnmpw"), STICKER_FORM);
	for (const other of ["https://docs.google.com/forms/d/e/somethingElse/viewform", "https://docs.google.com/forms/d/e/1FAIpQLSfL5KVqtT_qhTeePqIgDhaDSf-8ovzf6a2v6usblF8xgAnmpwX/viewform", "/faq/", "mailto:contact@analyticshour.io"])
		assert.equal(currentHref(other), other);
});

test("the list opens on the unsent, and can show the sent or every request", () => {
	const requests = [{ sent_at: null }, { sent_at: "2026-12-20T15:00:00.000Z" }];
	const shown = (show: unknown) => requests.filter((r) => inStickerView(stickerView(show), r));
	assert.deepEqual(shown("all"), requests);
	assert.deepEqual(shown("unsent"), [requests[0]]);
	assert.deepEqual(shown("sent"), [requests[1]]);
	// No choice, or one that isn't there: the unsent.
	for (const other of [null, undefined, "", "toString"]) assert.deepEqual(shown(other), [requests[0]]);
});
