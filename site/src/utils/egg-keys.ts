// The keys behind the Easter eggs (#97): P, I and E held down together, or
// "rockflag" typed, with or without a space. No imports and no page: the tests load this file on its own.

const CHORD = ["p", "i", "e"];
const WORD = "rockflag";

export type Egg = "pie" | "rockflag";

/** Follows the keys going down and up, and says which egg a key sets off. */
export function eggKeys() {
	const held = new Set<string>();
	let typed = "";
	return {
		down(key: string): Egg | null {
			const k = key.toLowerCase();
			if (k.length !== 1) return null; // Shift, arrows, F5…
			if (k === " ") return null; // "rock flag" counts too
			held.add(k);
			typed = (typed + k).slice(-WORD.length);
			if (typed === WORD) {
				typed = "";
				return "rockflag";
			}
			return CHORD.includes(k) && CHORD.every((c) => held.has(c)) ? "pie" : null;
		},
		up(key: string) {
			held.delete(key.toLowerCase());
		},
		/** For when a key's release may never arrive: another window, or Cmd on a Mac. */
		clear() {
			held.clear();
			typed = "";
		},
		pieHeld: () => CHORD.every((c) => held.has(c)),
	};
}
