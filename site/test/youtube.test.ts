import assert from "node:assert/strict";
import { test } from "node:test";
import { youtubePlayer } from "../src/utils/youtube.ts";

const at = (rest: string) => `https://www.youtube-nocookie.com/embed/${rest}`;

test("every kind of YouTube link plays from youtube-nocookie.com", () => {
	for (const link of [
		"https://www.youtube.com/embed/nQd7g565e2I",
		"https://www.youtube.com/watch?v=nQd7g565e2I",
		"https://m.youtube.com/watch?v=nQd7g565e2I&feature=share",
		"https://youtu.be/nQd7g565e2I",
		"https://youtube.com/shorts/nQd7g565e2I",
		"https://www.youtube-nocookie.com/embed/nQd7g565e2I",
	])
		assert.equal(youtubePlayer(link), at("nQd7g565e2I"), link);
});

test("start times and playlist players are kept", () => {
	assert.equal(youtubePlayer("https://youtu.be/nQd7g565e2I?t=90s"), at("nQd7g565e2I?start=90"));
	assert.equal(youtubePlayer("https://youtu.be/nQd7g565e2I?t=1m30s"), at("nQd7g565e2I?start=90"));
	assert.equal(youtubePlayer("https://www.youtube.com/watch?v=nQd7g565e2I&t=1h0m5s"), at("nQd7g565e2I?start=3605"));
	assert.equal(youtubePlayer("https://youtu.be/nQd7g565e2I?t=soon"), at("nQd7g565e2I"));
	assert.equal(youtubePlayer("https://www.youtube.com/embed/nQd7g565e2I?start=5&end=9"), at("nQd7g565e2I?start=5&end=9"));
	assert.equal(youtubePlayer("https://www.youtube.com/embed/videoseries?list=PLx"), at("videoseries?list=PLx"));
});

test("anything else is left alone", () => {
	for (const link of ["https://giphy.com/embed/3orif51nFygcGCGPmg", "https://www.youtube.com/@channel", "https://youtube.com.evil.example/embed/nQd7g565e2I", "javascript:alert(1)", "", undefined, 3])
		assert.equal(youtubePlayer(link), null, String(link));
});
