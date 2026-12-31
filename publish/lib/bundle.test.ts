// node --test publish/lib/*.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BundleError, htmlBlocks, readBundle, releaseInstant, slugify, sniffImage, transcriptBlocks, validateManifest } from "./bundle.ts";

const shell = { format: 1, episode_number: 314, slug: "314-working-title", title: "Working title", release_date: "2027-01-05" };

test("a shell (number, slug, title, date) is valid; so is a full manifest", () => {
	assert.deepEqual(validateManifest(shell), []);
	assert.deepEqual(
		validateManifest({
			...shell,
			hosts: ["Tim Wilson", "moe-kiss"],
			guests: ["Jane Doe"],
			sponsors: [{ sponsor: "stape", url: "https://stape.io/?utm_source=aph314" }, { sponsor: "ask-y" }],
			audio_url: "https://traffic.libsyn.com/secure/analyticshour/APH_314.mp3",
			seo_description: "Short.",
			show_notes_html: "<p>Hi</p>",
			photo_credit_html: 'Photo by <a href="https://unsplash.com/@x">X</a>',
			image_alt: "A cat",
			topics: ["ai"],
			links: [{ label: "Jane on LinkedIn", url: "https://linkedin.com/in/jane", kind: "Person" }],
			last_calls: [{ giver_name: "Tim Wilson", giver_role: "host", timestamp: "0:52:10", confirmed: true, links: [{ label: "A book", url: "https://example.com/b", kind: "Book" }] }],
		}),
		[],
	);
	assert.deepEqual(validateManifest({ ...shell, episode_number: null, slug: "bonus-thing" }), []);
});

test("the manifest's rules", () => {
	// links and last_calls go together; each test adds the other one empty.
	const problems = (m: object) => validateManifest({ ...shell, ...("links" in m && !("last_calls" in m) ? { last_calls: [] } : {}), ...("last_calls" in m && !("links" in m) ? { links: [] } : {}), ...m });
	assert.match(problems({ title: "#314: Title" })[0], /#NNN/);
	assert.match(problems({ slug: "315-other" })[0], /start with "314-"/);
	assert.match(problems({ slug: "314_Bad" })[0], /slug/);
	assert.match(problems({ release_date: "2027-02-30" })[0], /release_date/);
	assert.match(problems({ audio_url: "https://example.com/a.mp3" })[0], /libsyn/);
	assert.match(problems({ audio_url: "http://traffic.libsyn.com/a.mp3" })[0], /libsyn/);
	assert.match(problems({ seo_description: "x".repeat(160) })[0], /160 characters/);
	assert.deepEqual(problems({ seo_description: "x".repeat(159) }), []);
	assert.match(problems({ topics: ["Not A Slug"] })[0], /topics/);
	assert.match(problems({ links: [{ label: "x", url: "javascript:alert(1)" }] })[0], /url/);
	assert.match(problems({ links: [{ label: "x", url: "//evil.example/x" }] })[0], /url/);
	assert.match(problems({ links: [{ label: "x", url: "/\\evil.example/x" }] })[0], /url/);
	const site = { ...shell, links: [{ label: "x", url: "/2026/05/26/298-x/" }], last_calls: [{ giver_name: "Tim", giver_role: "host", confirmed: true, links: [{ label: "y", url: "/episodes/" }] }] };
	assert.deepEqual(validateManifest(site), []);
	assert.equal(site.links[0].url, "https://analyticshour.io/2026/05/26/298-x/"); // a path on the site becomes its address
	assert.equal(site.last_calls[0].links[0].url, "https://analyticshour.io/episodes/");
	assert.match(problems({ links: [{ label: "x", url: "https://a.example", kind: "Blog" }] })[0], /kind/);
	assert.match(problems({ last_calls: [{ giver_name: "Tim", giver_role: "host", confirmed: false, links: [] }] })[0], /not confirmed/);
	assert.match(problems({ last_calls: [1, 2].map(() => ({ giver_name: "Tim", giver_role: "host", confirmed: true, links: [] })) }).join(), /two/);
	assert.match(problems({ sponsors: [{ sponsor: "stape" }, { sponsor: "stape" }] }).join(), /twice/);
	assert.match(problems({ hosts: "Tim Wilson" })[0], /hosts must be a list/);
	assert.match(problems({ surprise: 1 })[0], /unknown key/);
	assert.match(validateManifest({ ...shell, format: 2 })[0], /format/);
	assert.match(validateManifest({ ...shell, links: [] }).join(), /go together/);
});

test("1:05 AM Eastern, in winter and in summer", () => {
	assert.equal(releaseInstant("2027-01-05"), "2027-01-05T06:05:00.000Z");
	assert.equal(releaseInstant("2027-07-06"), "2027-07-06T05:05:00.000Z");
	// The days the clocks change: 1:05 AM is before the change both times.
	assert.equal(releaseInstant("2027-03-14"), "2027-03-14T06:05:00.000Z");
	assert.equal(releaseInstant("2027-11-07"), "2027-11-07T05:05:00.000Z");
});

test("HTML: the allowlist, links, fixed keys", () => {
	const credit = htmlBlocks('Photo by <a href="https://unsplash.com/@x?utm_source=aph&amp;utm_medium=referral">Name</a> on <a href="https://unsplash.com/">Unsplash</a>', "photo_credit_html", "c");
	assert.equal(credit.length, 1);
	const defs = credit[0].markDefs as { href: string }[];
	assert.deepEqual(defs.map((d) => d.href), ["https://unsplash.com/@x?utm_source=aph&utm_medium=referral", "https://unsplash.com/"]);
	assert.deepEqual(htmlBlocks("<p>a</p><ul><li>b</li></ul>", "f", "n"), htmlBlocks("<p>a</p><ul><li>b</li></ul>", "f", "n"));
	assert.ok(htmlBlocks("<p>a</p>", "f", "n").every((b) => b._key.startsWith("n")));
	for (const bad of ["<script>x</script>", '<p style="color:red">x</p>', "<img src=x>", '<a href="javascript:x">x</a>', "<!-- hi -->", "<iframe></iframe>", "a < b"]) {
		assert.throws(() => htmlBlocks(bad, "f", "n"), BundleError, bad);
	}
	assert.throws(() => htmlBlocks("<p>ok</p>\n<p>ok</p>\n<div>no</div>", "show_notes_html", "n"), /line 3/);
	// A path on the site becomes its address, in the notes and the photo credit; "//" and "/\\" are still refused.
	const href = (html: string) => (htmlBlocks(html, "f", "n")[0].markDefs as { href: string }[])[0].href;
	assert.equal(href('<p>See <a href="/2026/05/26/298-x/?a=1&amp;b=2">#298</a></p>'), "https://analyticshour.io/2026/05/26/298-x/?a=1&b=2");
	assert.equal(href('Photo on <a href="/about/" >us</a>'), "https://analyticshour.io/about/");
	assert.deepEqual(htmlBlocks('<p><a href="/x/">x</a></p>', "f", "n"), htmlBlocks('<p><a href="https://analyticshour.io/x/">x</a></p>', "f", "n"));
	assert.throws(() => htmlBlocks('<p><a\nhref="/x/">x</a></p>\n<p>ok</p>\n<div>no</div>', "f", "n"), /line 4/); // a tag over two lines keeps its line count
	assert.equal(href('<p><a\nhref="/x/$1">x</a></p>'), "https://analyticshour.io/x/$1");
	for (const bad of ['<a href="//evil.example/x">x</a>', '<a href="/\\evil.example/x">x</a>', '<a href="relative">x</a>']) assert.throws(() => htmlBlocks(bad, "f", "n"), BundleError, bad);
});

test("transcript: one turn per line, time and speaker in bold", () => {
	const blocks = transcriptBlocks("00:00:15.32 | Tim Wilson: Hi, everyone.\n\n00:01:02.10 | Jane Doe: Hello: yes.\n");
	assert.equal(blocks.length, 2);
	assert.deepEqual((blocks[1].children as { text: string; marks: string[] }[]).map((c) => [c.text, c.marks]), [["00:01:02.10 | Jane Doe:", ["strong"]], [" Hello: yes.", []]]);
	assert.throws(() => transcriptBlocks("00:00:15 | Tim: ok\nno time here"), /line 2/);
});

test("slugify", () => {
	assert.equal(slugify("Aurélie Pols"), "aurelie-pols");
	assert.equal(slugify("Jack O'Hagan"), "jack-o-hagan");
	assert.equal(slugify("Dr. Rebecca Goldin"), "dr-rebecca-goldin");
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]), Buffer.from([0, 0, 5, 0, 0, 0, 2, 0xd0]), Buffer.alloc(16)]);

test("sniffImage reads PNG sizes and refuses other files", () => {
	assert.deepEqual(sniffImage(PNG), { mimeType: "image/png", ext: "png", width: 1280, height: 720 });
	assert.equal(sniffImage(Buffer.from("<svg></svg>")), null);
});

test("readBundle: fixed names, no links, no strays, alt text with an image", () => {
	const dir = mkdtempSync(join(tmpdir(), "bundle-"));
	writeFileSync(join(dir, "episode.json"), JSON.stringify({ ...shell, image_alt: "A cat" }));
	writeFileSync(join(dir, "image.png"), PNG);
	writeFileSync(join(dir, "transcript.txt"), "00:00:01.00 | Tim Wilson: Hi.");
	const b = readBundle(dir);
	assert.equal(b.image?.mimeType, "image/png");
	assert.equal(b.transcript, "00:00:01.00 | Tim Wilson: Hi.");

	writeFileSync(join(dir, "notes.txt"), "x");
	assert.throws(() => readBundle(dir), /unexpected file/);

	const d2 = mkdtempSync(join(tmpdir(), "bundle-"));
	writeFileSync(join(d2, "episode.json"), JSON.stringify(shell));
	symlinkSync("/etc/hosts", join(d2, "transcript.txt"));
	assert.throws(() => readBundle(d2), /not a plain file/);

	const d3 = mkdtempSync(join(tmpdir(), "bundle-"));
	writeFileSync(join(d3, "episode.json"), JSON.stringify(shell));
	writeFileSync(join(d3, "image.jpg"), PNG);
	assert.throws(() => readBundle(d3), /really a image\/png/);

	const d4 = mkdtempSync(join(tmpdir(), "bundle-"));
	writeFileSync(join(d4, "episode.json"), JSON.stringify(shell));
	writeFileSync(join(d4, "image.png"), PNG);
	assert.throws(() => readBundle(d4), /image_alt/);

	const d5 = mkdtempSync(join(tmpdir(), "bundle-"));
	mkdirSync(join(d5, "sub"));
	writeFileSync(join(d5, "episode.json"), JSON.stringify(shell));
	assert.throws(() => readBundle(d5), /unexpected file/);
});
