// node --test import/lib/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { linkKey, parseCsv, readReview, type Row } from "./reviewed-links.ts";
import type { LinkRecord } from "./links.ts";

const row = (row_id: string, person: string, last_call_id: string, answer = "Y", reassign_to = "", more: Partial<Row> = {}): Row => ({
	row_id, person, last_call_id, reassign_to, "Last Call?": answer, timestamp: "0:52:05", link_label: row_id, url: "https://example.com/", status: "", archive_url: "", proposed_kind: "",
	kind_confidence: "", kind_override: "", row_type: last_call_id ? "last_call" : "link (sponsor)", added_by: "", ...more,
});
const noLink = (n: number, person: string, timestamp: string) => row(`#293-LC${n}-nolink`, person, `#293-LC${n}`, "", "", { row_type: "last_call (no link)", timestamp });
function read(rows: Row[]) {
	const source = new Map<number, LinkRecord[]>();
	for (const r of rows) {
		const m = /^#(\d+)-L(\d+)$/.exec(r.row_id);
		if (m) source.set(Number(m[1]), [...(source.get(Number(m[1])) ?? []), { label: r.link_label, url: r.url, kind: null, position: Number(m[2]) } as LinkRecord]);
	}
	const { reviewed, errors } = readReview(rows, source);
	const who = (episode: number, position: number) => reviewed.lastCalls.get(episode)?.find((c) => c.key === reviewed.links.get(linkKey(episode, position))?.lastCall)?.giver ?? null;
	return { reviewed, errors, who };
}
const MICHAEL = "Michael Helbling (host)", MOE = "Moe Kiss (host)", TIM = "Tim Wilson (host)", JASON = "Jason Packer (guest)";

const ep293 = [
	noLink(1, JASON, "0:50:38"),
	row("#293-L3", MICHAEL, "#293-LC2", "Y", JASON),
	row("#293-L5", MICHAEL, "#293-LC2", "Y", MOE),
	noLink(3, TIM, "0:53:02"),
	row("#293-L6", MOE, "#293-LC4", "Y", TIM),
	row("#293-L7", MOE, "#293-LC4", "Y", TIM),
	row("#293-L10", MOE, "#293-LC4", "N"),
	row("#293-L1", "(sponsor)", "", "N"),
	row("#293-L8", "(sponsor)", "", "Y", MICHAEL),
];

test("#293: rows that share a last_call_id go to their final person", () => {
	const { errors, who, reviewed } = read(ep293);
	assert.deepEqual(errors, []);
	assert.deepEqual([3, 5, 6, 7, 8, 10, 1].map((p) => who(293, p)), ["Jason Packer", "Moe Kiss", "Tim Wilson", "Tim Wilson", "Michael Helbling", null, null]);
	// Same slugs as before the change: the number of each person's own Last Call.
	assert.deepEqual(reviewed.lastCalls.get(293)!.map((c) => [c.key, c.giver, c.timestamp, c.isNew]), [
		["1", "Jason Packer", "0:50:38", false], ["2", "Michael Helbling", "0:52:05", false], ["3", "Tim Wilson", "0:53:02", false], ["4", "Moe Kiss", "0:52:05", false],
	]);
});

test("someone with no Last Call in the episode gets one, whatever the row order", () => {
	const rows = [row("#158-L9", MOE, "#158-LC2", "Y", TIM, { timestamp: "0:50:00" }), row("#158-L10", MOE, "#158-LC2", "Y", TIM, { timestamp: "0:49:00" }), row("#158-L1", TIM, "#200-LC1", "N")];
	rows[2].row_id = "#200-L1";
	for (const list of [rows, [...rows].reverse()]) {
		const { errors, reviewed } = read(list);
		assert.deepEqual(errors, []);
		assert.deepEqual(reviewed.lastCalls.get(158), [{ key: "tim-wilson", giver: "Tim Wilson", role: "host", timestamp: "0:49:00", isNew: true }]);
	}
});

test("a Y row with no last_call_id gets one too, without the sponsor's time", () => {
	const { errors, reviewed } = read([row("#226-L6", "(sponsor)", "", "Y", "G. Elliott Morris (guest)")]);
	assert.deepEqual(errors, []);
	assert.deepEqual(reviewed.lastCalls.get(226), [{ key: "g-elliott-morris", giver: "G. Elliott Morris", role: "guest", timestamp: "", isNew: true }]);
});

test("names match without case or accents; a name alone works when they have a Last Call", () => {
	const { errors, who } = read([noLink(1, "José Núñez (guest)", "0:50:00"), row("#293-L2", MOE, "#293-LC2", "Y", "jose nunez")]);
	assert.deepEqual(errors, []);
	assert.equal(who(293, 2), "José Núñez");
});

test("what can't be read still stops the import", () => {
	const refused: [Row, RegExp][] = [
		[row("#1-L1", "(sponsor)", "", "Y"), /can't tell whose/],
		[row("#1-L1", MOE, "#1-LC1", "Y", "Somebody Else"), /can't tell whose/],
		[row("#1-L1", MOE, "#1-LC1", "Y", "Tim Wilsn (host)"), /misspelled/],
		[row("#1-L1", MOE, "#1-LC1", "Y", "Moe Kiss (guest)"), /is a host in this episode/],
		[row("#1-L1", MOE, "#1-LC1", "N", TIM), /only works on Y rows/],
		[row("#1-L1", MOE, "#2-LC1", "Y"), /another episode's/],
	];
	for (const [r, message] of refused) assert.match(read([r]).errors.join("\n"), message);
});

test("CSV columns are found by name", () => {
	const names = Object.keys(row("", "", ""));
	const r = row("#293-L8", "(sponsor)", "", "Y", MICHAEL, { link_label: 'a "b", c' });
	const csv = (cols: string[]) => [cols, cols.map((c) => (r as Record<string, string>)[c.trim()] ?? "yes")].map((l) => l.map((v) => `"${v.replace(/"/g, '""')}"`).join(",")).join("\r\n");
	const pick = (parsed: Row[]) => Object.fromEntries(names.map((n) => [n, parsed[0][n]]));
	assert.deepEqual(pick(parseCsv(csv([...names, "filled_by_claude"]))), r);
	assert.deepEqual(pick(parseCsv(csv(["filled_by_claude", "", ...[...names].reverse(), ""]))), r);
	assert.deepEqual(pick(parseCsv(csv(names.map((n) => `${n} `)))), r);
	assert.throws(() => parseCsv(csv([...names, "reassign_to"])), /more than one column named reassign_to/);
	assert.throws(() => parseCsv(csv(names.filter((n) => n !== "row_type"))), /no column\(s\) row_type/);
});
