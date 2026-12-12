// Find the Last Calls segment and split it into one Last Call per person.
// docs/requirements/last-calls-and-link-types.md, section 4.
import { firstName, type Turn } from "./transcript.ts";

export type Confidence = "high" | "medium" | "low";

export type Segment = {
	start: number;
	/** First turn after the segment (exclusive). */
	end: number;
	confidence: Confidence;
	why: string;
};

export type LastCall = {
	id: string;
	giver: string;
	role: Turn["role"];
	/** Turn that opens this person's Last Call. */
	first: number;
	/** Turns [first, until) belong to this Last Call's block. */
	until: number;
	text: string;
	confidence: Confidence;
	notes: string[];
};

/** A host's set phrase that opens the segment. */
const SET_PHRASE =
	/one (?:of the )?things? we (?:love |like )?(?:to )?do|(?:a |the )?thing we do|go(?:ing)? around|around the horn|do (?:a |our )?last calls?|share (?:a |our )?last calls?|\bour last calls?|time for (?:a |our )?last calls?|(?:do you|who) ha(?:ve|s) a last call|doing last calls|we do (?:a )?last calls?|do some last calls|(?:jump|get|move) into (?:our |the )?last calls?|hear your last calls?|we (?:do )?have last calls|things we(?:'ll)? (?:be |love |like )?[^.]{0,25}is (?:the|our|a|what we call our) last call|for (?:his|her|your) last call/i;
/** The same invitation without the words "last call". */
const NO_NAME_PHRASE = /around the horn[^.]{0,120}of interest/i;
/** Someone is still giving or being asked for a Last Call. */
const STILL_GOING = /\b(?:my|your)\b[^.?!]{0,20} (?:last|les) calls?\b|what about you\b/i;
/** Handing over to the next person. */
const HANDOFF = /what'?s your last call|what(?:'s| is| do you have)[^.?]{0,20}last call|do you have a last call|what about you|over to you|share your last call|why don't you (?:go|share|kick)|what do you have/i;
/** First person, giving one's own. */
const GIVING =
	/\b(?:my (?:last call|other last call|first one|one)|mine is|i(?:'ve| have) got (?:a|two|one)\b|i(?:'m| am) (?:gonna|going to) (?:do|go)|i have (?:two|a twofer|a two-fer|one)|two-?fer|i'll go first|i'd love to go first|i do have a last call|i got two)\b/i;
const SPONSOR = /brought to you by|our sponsor|quick break|word from our|our friends (?:at|over at)|free (?:trial|for six months)|\.com ?slash/i;

export function findSegment(turns: Turn[]): Segment | null {
	const from = Math.floor(turns.length * 0.5);
	// The host's sign-off. What follows is the outro and the outtakes.
	const signOff = turns.findIndex((t, k) => k >= from && t.role !== "announcer" && /keep analy[sz]ing/i.test(t.text));
	const limit = signOff >= 0 ? signOff + 1 : turns.length;
	let start = -1;
	let confidence: Confidence = "high";
	let why = "";
	for (let k = from; k < limit; k++) {
		const tu = turns[k];
		if (tu.role !== "host") continue;
		// A short aside ("Is that gonna be your last call?") is a joke, not the start.
		// An outtake (#304), or "we're not gonna do last calls this episode".
		if (/are we doing last calls|\b(?:not (?:gonna |going to )?do(?:ing)?|skip(?:ping)?|no) (?:a |any |the )?last calls?/i.test(tu.text)) continue;
		const re = /last call/i.test(tu.text) && SET_PHRASE.test(tu.text) ? SET_PHRASE : NO_NAME_PHRASE.test(tu.text) ? NO_NAME_PHRASE : null;
		if (re) {
			start = k;
			why = `set phrase: "${quote(tu.text, re)}"`;
			break;
		}
	}
	if (start < 0) {
		for (let k = from; k < limit; k++) {
			const tu = turns[k];
			if (tu.role === "host" && HANDOFF.test(tu.text) && /last call/i.test(tu.text)) {
				start = k;
				confidence = "medium";
				why = `no set phrase; first hand-off: "${quote(tu.text, HANDOFF)}"`;
				break;
			}
		}
	}
	if (start < 0) return null;
	// End: the sign-off, else the announcer's outro. Thanks for coming on /
	// having me ends it sooner, unless someone still gives or is asked for a
	// Last Call after that ("thank you for having me. My last call is …").
	const closing = (k: number) =>
		turns[k].text.search(
			turns[k].role === "host"
				? /keep analy[sz]ing|thank(?:s| you)[^.]{0,25} for having me|thank(?:s| you)[^.]{0,40} for (?:coming on|joining us|being (?:on|here|our guest))/i
				: /keep analy[sz]ing|thank(?:s| you)[^.]{0,25} for having me/i,
		);
	// Some 2026 transcripts label stray lines "Announcer" mid-show; that only ends the segment when nobody goes on.
	const goesOn = (k: number) => turns.slice(k, limit).some((t, n) => (n > 0 || t.role !== "host") && STILL_GOING.test(t.text));
	let end = limit;
	for (let k = start + 1; k < limit; k++) {
		if (turns[k].role === "announcer") {
			if (goesOn(k)) continue;
			end = k;
			break;
		}
		const close = closing(k);
		if (close < 0 || (k !== signOff && goesOn(k))) continue;
		// A host's own Last Call often runs straight into the sign-off: keep that turn.
		end = close > 200 ? k + 1 : k;
		break;
	}
	return { start, end, confidence, why };
}

/** The turn opens with or speaks to its own speaker by first name: the label may be wrong. */
export function suspectLabel(tu: Turn): string | null {
	const fn = firstName(tu.speaker);
	if (!fn || fn.length < 3 || !/\s/.test(tu.speaker)) return null;
	const re = new RegExp(`(?:^|[.?!]\\s+)(?:(?:over to you|thanks?|thank you|okay|ok|alright|all right|and|so)[, ]+)?${fn}\\b[,?]|\\b(?:what about you|over to you|thanks|thank you),? ${fn}\\b`, "i");
	return re.test(tu.text) ? `the turn labelled ${tu.speaker} addresses "${fn}": speaker label may be wrong` : null;
}

export function splitLastCalls(turns: Turn[], seg: Segment): LastCall[] {
	const calls: LastCall[] = [];
	const seen = new Set<string>();
	// Who gets handed to by name, and where: someone handed to later isn't
	// opening their Last Call with an earlier long turn, they're still talking.
	const invitations: { at: number; name: string }[] = [];
	for (let k = seg.start; k < seg.end; k++) {
		const n = invitee(turns, k, seg);
		if (n) invitations.push({ at: k, name: n });
	}
	let current: LastCall | null = null;
	let invited: string | null = null; // first name handed to by the previous turn
	for (let k = seg.start; k < seg.end; k++) {
		const tu = turns[k];
		if (tu.role !== "host" && tu.role !== "guest") continue;
		const giving = GIVING.test(tu.text);
		const handsOff = HANDOFF.test(tu.text.slice(-160)) && !giving;
		const fn = firstName(tu.speaker).toLowerCase();
		const wasInvited = invited !== null && invited === fn;
		const isStart = k === seg.start;
		// Sponsor reads inside the segment aren't a Last Call.
		const sponsorOnly = SPONSOR.test(tu.text) && !giving && !wasInvited;
		let opens = false;
		let how = "";
		if (!seen.has(tu.speaker) && !sponsorOnly) {
			if (wasInvited) [opens, how] = [true, "handed to by name"];
			else if (giving && !(isStart && !/my last call/i.test(tu.text))) [opens, how] = [true, `says "${quote(tu.text, GIVING)}"`];
			else if (
				!isStart &&
				!handsOff &&
				tu.text.length >= 220 &&
				current?.giver !== tu.speaker &&
				!invitations.some((v) => v.at > k && v.name === fn)
			)
				[opens, how] = [true, "long turn, no hand-off"];
		}
		if (opens) {
			if (current) current.until = k;
			const notes: string[] = [];
			const sus = suspectLabel(tu);
			if (sus) notes.push(sus);
			current = {
				id: "",
				giver: tu.speaker,
				role: tu.role,
				first: k,
				until: seg.end,
				text: tu.text,
				confidence: how === "long turn, no hand-off" || sus ? "medium" : "high",
				notes: [`opens: ${how}`, ...notes],
			};
			calls.push(current);
			seen.add(tu.speaker);
		} else if (current && tu.speaker === current.giver) {
			current.text += " " + tu.text;
		}
		invited = invitee(turns, k, seg);
	}
	calls.forEach((c, n) => (c.id = `LC${n + 1}`));
	return calls;
}

/** Whom turn k hands to: "Moe, what about you?" / "Okay, Tim, what's your last call?" (lowercased first name). */
function invitee(turns: Turn[], k: number, seg: Segment): string | null {
	const tu = turns[k];
	if (!(HANDOFF.test(tu.text.slice(-200)) || (k === seg.start && SET_PHRASE.test(tu.text)))) return null;
	const own = firstName(tu.speaker).toLowerCase();
	const tail = tu.text.slice(-200).toLowerCase();
	const names = [...new Set(turns.map((x) => firstName(x.speaker).toLowerCase()).filter((n) => n.length > 1))];
	let best = -1;
	let who: string | null = null;
	for (const n of names) {
		const at = tail.search(new RegExp(`\\b${n}\\b`));
		const last = at < 0 ? -1 : tail.lastIndexOf(n);
		if (last > best && n !== own) [best, who] = [last, n];
	}
	// "you're our guest. Do you have a last call" with no name: the guest.
	if (best < 0 && /our guest|you'?re (?:our )?guest/.test(tail)) {
		const g = turns.find((x) => x.role === "guest");
		if (g) who = firstName(g.speaker).toLowerCase();
	}
	return who;
}

function quote(text: string, re: RegExp): string {
	const m = text.match(re);
	if (!m || m.index === undefined) return text.slice(0, 60);
	return text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).trim();
}
