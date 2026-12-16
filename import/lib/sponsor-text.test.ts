// What counts as old sponsor text, and what has to stay.
import assert from "node:assert/strict";
import { test } from "node:test";
import { likeSponsorParagraph, sponsorLink, sponsorParagraph } from "./sponsor-text.ts";

const p = (text: string, more = {}) => ({ _type: "block", style: "normal", children: [{ _type: "span", text }], ...more });
const ASK_Y = "brought to you by Prism from Ask-Y—your agentic analytics platform for automating analytics, exploring data, creating repeatable workflows, and delivering accurate insights—all without the need for manual query writing.";
const STAPE = "brought to you by Stape, your all-in-one solution for server-side tagging.";

test("the Ask-Y and Stape paragraphs go, first or second", () => {
	for (const s of [ASK_Y, STAPE]) for (const start of ["This episode is ", "This episode is also "]) assert.equal(sponsorParagraph(p(start + s)), true, start + s);
});

test("Recast's segment, prose and run-together paragraphs stay", () => {
	assert.equal(sponsorParagraph(p("This episode's Measurement Bite from show sponsor Recast is a quick explanation of power analysis.")), false);
	assert.equal(sponsorParagraph(p("Stape and Ask-Y came up in the show.")), false);
	assert.equal(sponsorParagraph(p(`This episode is ${STAPE} ${"And then the conversation turned to something else. ".repeat(6)}`)), false);
	assert.equal(sponsorParagraph(p(`This episode is ${STAPE}`, { listItem: "bullet" })), false);
	// Another sponsor's line stays, but is reported.
	const other = p("This episode is brought to you by Someone New.");
	assert.equal(sponsorParagraph(other), false);
	assert.equal(likeSponsorParagraph(other), true);
});

test("only the bare sponsor links of #171 to #201 go", () => {
	const op = { label: "ObservePoint", url: "https://www.observepoint.com/request-pages/analytics-power-hour" };
	const c = { label: "Conductrics", url: "https://conductrics.com/" };
	assert.equal(sponsorLink(171, op), true);
	assert.equal(sponsorLink(174, { label: "ObservePoint", url: "https://www.observepoint.com/" }), true);
	assert.equal(sponsorLink(195, { ...op, label: "Observepoint" }), true);
	assert.equal(sponsorLink(201, { label: "Conductrics", url: "https://conductrics.com" }), true);
	// Before and after they were sponsors, and bonus episodes.
	assert.equal(sponsorLink(136, c), false);
	assert.equal(sponsorLink(202, c), false);
	assert.equal(sponsorLink(undefined, c), false);
	// Their articles and tools.
	assert.equal(sponsorLink(200, { label: "AB Testing: Ruling Out to Conclude", url: "https://blog.conductrics.com/ab-testing-ruling-out-to-conclude/" }), false);
	assert.equal(sponsorLink(190, { label: "ObservePoint's 2022 Digital Governance Report", url: "https://www.observepoint.com/2022-digital-governance-report" }), false);
	assert.equal(sponsorLink(190, { label: "ObservePoint", url: "https://www.observepoint.com/2022-digital-governance-report" }), false);
});
