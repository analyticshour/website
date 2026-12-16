import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { uploadHash } from "../src/utils/old-uploads.ts";
import { isDateArchive } from "../src/utils/to-episodes.ts";

test("old upload addresses", () => {
	const files = { "2020/01/a.jpg": "A", "2017/02/c-1024x681.jpg": "C" };
	assert.equal(uploadHash(files, "2020/01/a.jpg"), "A");
	assert.equal(uploadHash(files, "2020/01/a-300x200.jpg"), "A");
	assert.equal(uploadHash(files, "2017/02/c-1024x681.jpg"), "C");
	// Same name, another month: another file.
	for (const p of ["2020/02/a.jpg", "a.jpg", "constructor", ""]) assert.equal(uploadHash(files, p), null, p);
});

test("the survey questionnaire is listed", () => {
	const files = JSON.parse(readFileSync(new URL("../src/data/old-uploads.json", import.meta.url), "utf8"));
	assert.ok(uploadHash(files, "2025/01/APH-Listener-Survey-Google-Forms.pdf"));
});

test("date archives", () => {
	for (const p of ["/2016/", "/2016", "/2016/12/", "/2016/12/20/", "/2016/page/2/", "/2016/12/page/2/"]) assert.equal(isDateArchive(p), true, p);
	for (const p of ["/about/", "/20160/", "/3016/", "/2016/13/", "/2016/12/32/", "/2016/x/", "/2016/page/", "/2016/page/x/", "/2016/12/20/a/"]) assert.equal(isDateArchive(p), false, p);
});
