// Transcript lines → speaker turns, with speaker names resolved.
//
// The transcripts come in four line formats:
//   00:00:04.90 [Michael Helbling]: …     (2017 machine re-transcriptions, 2025)
//   0:00:26 Michael Helbling: …            (2020-2023, full names or initials)
//   41:50 MH: …                            (2017-2018, initials)
//   00:53:19.61 | Michael Helbling: …      (2026)
// Lines with no timestamp ("[music]", a paragraph that continues a turn) are
// appended to the previous turn.

export type Role = "host" | "guest" | "announcer" | "other";
export type Turn = {
	/** Index in the turn list. */
	i: number;
	/** Seconds from the start, when the line has a timestamp. */
	t: number | null;
	/** The timestamp as written. */
	ts: string | null;
	/** Speaker as labelled in the transcript. */
	label: string;
	/** Resolved full name (initials expanded), or the label. */
	speaker: string;
	role: Role;
	text: string;
};

/** Everyone who has hosted, with the initials older transcripts use. */
export const HOSTS: Record<string, string> = {
	MH: "Michael Helbling",
	TW: "Tim Wilson",
	MK: "Moe Kiss",
	VK: "Val Kroll",
	JH: "Julie Hoyer",
	JC: "Jim Cain",
};
const HOST_NAMES = new Set(Object.values(HOSTS));

const LINE_RE =
	/^\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?)\s*(?:\|\s*)?(?:\[([^\]]{1,60})\]|([A-Z][\p{L}.'’-]*(?: [A-Z][\p{L}.'’-]*){0,3}))\s*:\s*(.*)$/su;

export function seconds(ts: string): number {
	return ts
		.split(":")
		.map(Number)
		.reduce((acc, n) => acc * 60 + n, 0);
}

/** Display form, h:mm:ss. */
export function hms(t: number): string {
	const s = Math.floor(t);
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	return `${h}:${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Guest names from the title: "… with Dr. Debbie Berebichez", "… With Viyaleta Apgar and Jane Doe". */
export function guestsFromTitle(title: string): string[] {
	const m = title.match(/\bwith\s+(.+)$/i);
	if (!m) return [];
	return m[1]
		.replace(/[!?.]+$/, "")
		.split(/\s*(?:,|&|\band\b)\s*/)
		.map((s) => s.replace(/^(?:Dr\.?|Prof\.?|Professor)\s+/i, "").trim())
		.filter((s) => /^[A-Z][\p{L}'’-]+(?: [A-Z][\p{L}.'’-]+)+$/u.test(s));
}

const initialsOf = (name: string) =>
	name
		.split(/\s+/)
		.map((w) => w[0])
		.join("")
		.toUpperCase();

/**
 * Labels that are a first name or a guest's initials, resolved to full names:
 * - "Tim" → the host, unless a guest in the title has that first name;
 *   "Michele" → the guest in the title;
 * - "AV" → a name with those initials in the show notes or the transcript,
 *   or, when the title names one guest, that guest ("DF" for Dr. Peter Fader).
 * Only for labels used at least 8 times; a panel's other voices stay as labelled.
 */
function resolveLabels(turns: Turn[], guests: string[], otherText: string) {
	const count = new Map<string, number>();
	for (const t of turns) if (t.role === "other") count.set(t.label, (count.get(t.label) ?? 0) + 1);
	const names = new Map<string, number>();
	for (const m of `${otherText} ${turns.map((t) => t.text).join(" ")}`.matchAll(/\b(\p{Lu}\p{Ll}[\p{L}'’-]*) (\p{Lu}\p{Ll}[\p{L}'’-]+)\b/gu)) names.set(m[0], (names.get(m[0]) ?? 0) + 1);
	const known = [...HOST_NAMES, "Josh Crowhurst"];
	const heard = new Set(turns.map((t) => t.speaker));
	const initialLabels = [...count].filter(([l, n]) => /^[A-Z]{2,3}$/.test(l) && n >= 8);
	for (const [label, n] of count) {
		let name: string | undefined;
		let role: Role = "guest";
		if (/^\p{Lu}\p{Ll}+$/u.test(label)) {
			const g = guests.filter((x) => firstName(x) === label);
			const h = known.filter((x) => firstName(x) === label);
			name = g.length === 1 ? g[0] : g.length === 0 ? h[0] : undefined;
			if (name && !g.length && HOST_NAMES.has(name)) role = "host";
		} else if (/^[A-Z]{2,3}$/.test(label) && n >= 8) {
			const free = guests.filter((g) => !heard.has(g));
			const byName = [...names].filter(([x]) => initialsOf(x) === label && !known.includes(x) && otherText.includes(x)).sort((a, b) => b[1] - a[1])[0];
			name = free.length === 1 && initialLabels.length === 1 ? free[0] : (byName?.[0] ?? label);
		}
		if (name) for (const t of turns) if (t.label === label && t.role === "other") [t.speaker, t.role] = [name, role];
	}
}

export function parseTurns(lines: string[], title: string, otherText = ""): { turns: Turn[]; guests: string[] } {
	const guests = guestsFromTitle(title);
	const byInitials = new Map<string, string>(Object.entries(HOSTS));
	for (const g of guests) {
		const ini = initialsOf(g);
		// A guest whose initials match a host's would be ambiguous; leave it to full-name labels.
		if (!byInitials.has(ini)) byInitials.set(ini, g);
		const first = g.split(" ")[0];
		const last = g.split(" ").at(-1)!;
		byInitials.set(first[0] + last[0], g);
	}
	const turns: Turn[] = [];
	for (const raw of lines) {
		const line = raw.trim();
		if (!line) continue;
		const m = line.match(LINE_RE);
		if (m) {
			const label = (m[2] ?? m[3]).trim();
			const speaker = byInitials.get(label) ?? label;
			turns.push({ i: turns.length, t: seconds(m[1]), ts: m[1], label, speaker, role: roleOf(speaker, guests), text: m[4].trim() });
		} else if (turns.length && !/^\[[^\]]*\]$/.test(line)) {
			turns[turns.length - 1].text += " " + line;
		}
	}
	resolveLabels(turns, guests, otherText);
	return { turns, guests };
}

function roleOf(speaker: string, guests: string[]): Role {
	if (/^announcer$/i.test(speaker)) return "announcer";
	if (guests.some((g) => sameName(g, speaker))) return "guest";
	if (HOST_NAMES.has(speaker)) return "host";
	// A full name that isn't a host is a guest the title doesn't name (a second
	// guest, a co-host's spelling the title lacks); a clip ("Charles Barkley")
	// shows up after the outro, outside any segment we read.
	return /\s/.test(speaker) ? "guest" : "other";
}

export function sameName(a: string, b: string): boolean {
	const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, "");
	return norm(a) === norm(b) || norm(a).split(" ").at(-1) === norm(b).split(" ").at(-1) && norm(a)[0] === norm(b)[0];
}

export const firstName = (name: string) => name.split(/\s+/)[0];
