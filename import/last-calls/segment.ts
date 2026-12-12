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
	/one (?:of the )?things? we (?:love |like )?(?:to )?do|(?:a |the )?thing we do|go(?:ing)? around|around the horn|do (?:a |our )?last calls?|share (?:a |our )?last calls?|\bour last calls?|time for (?:a |our )?last calls?|(?:do you|who) ha(?:ve|s) a last call|doing last calls|we do a last call/i;
/** Handing over to the next person. */
const HANDOFF = /what'?s your last call|what(?:'s| is| do you have)[^.?]{0,20}last call|do you have a last call|what about you|over to you|share your last call|why don't you (?:go|share|kick)|what do you have/i;
/** First person, giving one's own. */
const GIVING =
	/\b(?:my (?:last call|other last call|first one|one)|mine is|i(?:'ve| have) got (?:a|two|one)\b|i(?:'m| am) (?:gonna|going to) (?:do|go)|i have (?:two|a twofer|a two-fer|one)|two-?fer|i'll go first|i'd love to go first|i do have a last call|i got two)\b/i;
const SPONSOR = /brought to you by|our sponsor|quick break|word from our|our friends (?:at|over at)|free (?:trial|for six months)|\.com ?slash/i;

export function findSegment(turns: Turn[]): Segment | null {
	const from = Math.floor(turns.length * 0.5);
	let start = -1;
	let confidence: Confidence = "high";
	let why = "";
	for (let k = from; k < turns.length; k++) {
		const tu = turns[k];
		if (tu.role !== "host" || !/last call/i.test(tu.text)) continue;
		// A short aside ("Is that gonna be your last call?") is a joke, not the start.
		if (SET_PHRASE.test(tu.text)) {
			start = k;
			why = `set phrase: "${quote(tu.text, SET_PHRASE)}"`;
			break;
		}
	}
	if (start < 0) {
		for (let k = from; k < turns.length; k++) {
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
	// End: the outro (announcer), "keep analyzing", or thanks for coming on / having me.
	let end = turns.length;
	for (let k = start + 1; k < turns.length; k++) {
		const tu = turns[k];
		if (tu.role === "announcer") {
			end = k;
			break;
		}
		const close = tu.text.search(
			tu.role === "host"
				? /keep analyzing|thank(?:s| you)[^.]{0,25} for having me|thank(?:s| you)[^.]{0,40} for (?:coming on|joining us|being (?:on|here|our guest))/i
				: /keep analyzing|thank(?:s| you)[^.]{0,25} for having me/i,
		);
		if (close >= 0) {
			// A host's own Last Call often runs straight into the sign-off: keep that turn.
			end = close > 200 ? k + 1 : k;
			break;
		}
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
