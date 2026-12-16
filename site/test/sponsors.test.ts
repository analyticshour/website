// Which sponsors a page shows, and in what order (src/utils/sponsor-rules.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { covers, dayIn, dayTurn, episodeTurn, inTurn, sponsorsAt, type Sponsor } from "../src/utils/sponsor-rules.ts";

const NY = "America/New_York";
// As seeded: episodes publish at 1:05 AM Eastern, and a sponsor's dates are those of its first and last episode.
const askY: Sponsor = { id: "a", name: "Ask-Y", start_date: "2025-12-23T06:05:00.000Z" };
const stape: Sponsor = { id: "s", name: "Stape", start_date: "2026-06-09T05:05:00.000Z" };
const recast: Sponsor = { id: "r", name: "Recast", start_date: "2025-09-16T05:05:00.000Z", end_date: "2026-01-20T06:05:00.000Z" };
const names = (list: Sponsor[]) => list.map((s) => s.name).join(", ");

test("the first and last day count, whatever the time", () => {
	for (const zone of [NY, "America/Chicago", "UTC"]) {
		const on = (iso: string) => covers(recast, dayIn(iso, zone), zone);
		assert.equal(on("2025-09-15T05:05:00.000Z"), false, zone);
		assert.equal(on("2025-09-16T05:05:00.000Z"), true, zone);
		assert.equal(on("2026-01-20T06:05:00.000Z"), true, zone);
		assert.equal(on("2026-02-03T06:05:00.000Z"), false, zone);
	}
	// Last day picked in the admin as Dec 22, midnight, New York: the Dec 22 episode (1:05 AM) is still theirs.
	const leaving: Sponsor = { ...stape, end_date: "2026-12-22T05:00:00.000Z" };
	assert.equal(covers(leaving, dayIn("2026-12-22T06:05:00.000Z", NY), NY), true);
	assert.equal(covers(leaving, dayIn("2026-12-23T06:05:00.000Z", NY), NY), false);
	// Late on Dec 22 in New York is Dec 23 in UTC.
	assert.equal(dayIn("2026-12-23T03:00:00.000Z", NY), "2026-12-22");
});

test("no end date is current; no start date, or one to come, is not shown", () => {
	assert.equal(covers(askY, "2030-01-01", NY), true);
	assert.equal(covers({ ...askY, end_date: "" }, "2030-01-01", NY), true);
	assert.equal(covers({ ...askY, start_date: null }, "2030-01-01", NY), false);
	assert.equal(covers(askY, "2025-12-22", NY), false);
});

test("odd and even episodes swap the order, as the audio reads do", () => {
	const order = (n: number | null) => names(inTurn([stape, askY], episodeTurn(n)));
	assert.equal(order(313), "Ask-Y, Stape");
	assert.equal(order(312), "Stape, Ask-Y");
	assert.equal(order(307), "Ask-Y, Stape");
	assert.equal(order(null), "Ask-Y, Stape", "a bonus episode has no number");
	assert.equal(order(0), "Stape, Ask-Y", "never a negative place");
});

test("the home page's sponsors change when an episode comes out, not between episodes", () => {
	const on = (latest: string | null) => names(sponsorsAt([recast, askY, stape], latest, NY, 0));
	// #289 is Recast's last: they stay until #290 is out.
	assert.equal(on("2026-01-20T06:05:00.000Z"), "Recast, Ask-Y");
	assert.equal(on("2026-02-03T06:05:00.000Z"), "Ask-Y");
	// #298, then #299, Stape's first.
	assert.equal(on("2026-05-26T05:05:00.000Z"), "Ask-Y");
	assert.equal(on("2026-06-09T05:05:00.000Z"), "Ask-Y, Stape");
	assert.equal(on(null), "", "no public episode");
});

test("the home page's order moves on by one a day, with any number of sponsors", () => {
	const three = [stape, askY, recast];
	const firsts = ["2026-12-30", "2026-12-31", "2027-01-01"].map((d) => inTurn(three, dayTurn(d))[0].name);
	assert.equal(new Set(firsts).size, 3);
	assert.equal(dayTurn("2027-01-01") - dayTurn("2026-12-31"), 1);
	assert.deepEqual(inTurn([], 5), []);
	assert.equal(names(three), "Stape, Ask-Y, Recast", "the list passed in is left as it was");
});
