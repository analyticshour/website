// Find where each link is spoken in the transcript.
//
// A link's words (its label, minus kind words, plus the site name and path
// words of its URL) are scored against each turn, each word weighted by how
// rare it is in this episode's transcript. Transcription errors are common
// ("Labatut" as "Labotute"), so long words also match a near spelling.
import type { Turn } from "./transcript.ts";

export type Mention = { turn: number; score: number; words: string[] };

const STOP = new Set(
	(
		"the a an and or of to in on for with by from at as is are was be it its this that these those how why what who when where " +
		"your you our we us they their my me i he she his her them not no yes all any can will just about into over more most " +
		"book books article video podcast episode blog post paper report study website site page new via part one two three " +
		// The show's own name is in half the turns and many labels.
		"analytics power hour aph " +
		"amazon com www http https html htm org net io co uk php aspx index utm source medium campaign content dp gp product ref"
	).split(" "),
);

export function words(s: string): string[] {
	return s
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[’']s\b/g, "")
		.split(/[^a-z0-9]+/)
		.filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d{1,2}$/.test(w));
}

/** Words that name the link: label (kind parenthetical removed) and URL host and path. */
export function linkWords(label: string, url: string): string[] {
	const out = new Set(words(label.replace(/^\s*[[(][^\])]{1,40}[\])]\s*/, "")));
	try {
		const u = new URL(url);
		const host = u.hostname.replace(/^www\./, "").split(".");
		// The registrable name: "podtrac" in analytics.podtrac.com, "pudding" in pudding.cool.
		const name = host.length >= 2 ? host[host.length - 2] : host[0];
		if (!["amazon", "youtube", "youtu", "medium", "substack", "google", "linkedin", "github", "bit", "twitter"].includes(name))
			for (const w of words(name)) out.add(w);
		// Path words only when the label is thin (a bare name or link text).
		if (out.size < 2) for (const w of words(decodeURIComponent(u.pathname))) if (!/\d{4,}/.test(w)) out.add(w);
	} catch {
		/* no URL */
	}
	return [...out];
}

function similar(a: string, b: string): boolean {
	if (a === b) return true;
	// One extra letter at the end: "Hamel" / "Hamele", "Stephan" / "Stephane".
	if (Math.min(a.length, b.length) >= 5 && Math.abs(a.length - b.length) === 1 && (a.startsWith(b) || b.startsWith(a))) return true;
	if (a.length < 6 || b.length < 6 || Math.abs(a.length - b.length) > 2 || a[0] !== b[0]) return false;
	// Levenshtein, bounded.
	const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		let diag = prev[0];
		prev[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = prev[j];
			prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
			diag = tmp;
		}
	}
	return 1 - prev[b.length] / Math.max(a.length, b.length) >= 0.75;
}

export class TranscriptIndex {
	turnWords: Set<string>[];
	df = new Map<string, number>();
	n: number;
	/** Words never counted: the speakers' own names ("Tim", "Wilson") are everywhere. */
	ignore: Set<string>;
	constructor(turns: Turn[], ignore: Iterable<string> = []) {
		this.ignore = new Set(ignore);
		// Each turn's words, plus adjacent pairs joined ("Observe Point" → observepoint).
		this.turnWords = turns.map((t) => {
			const ws = words(t.text);
			const set = new Set(ws);
			for (let i = 1; i < ws.length; i++) set.add(ws[i - 1] + ws[i]);
			return set;
		});
		this.n = turns.length;
		for (const ws of this.turnWords) for (const w of ws) this.df.set(w, (this.df.get(w) ?? 0) + 1);
	}
	idf(w: string): number {
		return Math.log((this.n + 1) / ((this.df.get(w) ?? 0) + 1)) + 0.5;
	}
	/** Every turn that names the link, best first. score is 0..1: the share of the link's (weighted) words found. */
	mentions(label: string, url: string): Mention[] {
		const lw = linkWords(label, url).filter((w) => !this.ignore.has(w));
		if (!lw.length) return [];
		// Weight: rarity in this transcript; words never spoken still count in
		// the denominator, but only up to the 5 most distinctive words, so a
		// long subtitle doesn't drown a clear mention of the title.
		const weights = lw.map((w) => ({ w, wt: Math.min(this.idf(w), 5) })).sort((a, b) => b.wt - a.wt);
		const top = weights.slice(0, 5);
		const denom = top.reduce((s, x) => s + x.wt, 0);
		const out: Mention[] = [];
		this.turnWords.forEach((tw, turn) => {
			let score = 0;
			const found: string[] = [];
			for (const { w, wt } of weights) {
				if (tw.has(w)) {
					score += wt;
					found.push(w);
				} else if (w.length >= 5) {
					for (const x of tw)
						if (similar(w, x)) {
							score += wt * 0.8;
							found.push(`${w}~${x}`);
							break;
						}
				}
			}
			if (!found.length) return;
			const s = Math.min(1, score / denom);
			// One short or common word isn't a mention.
			const strongSingle = found.length === 1 && found[0].length >= 6 && (this.df.get(found[0]) ?? 0) <= 2;
			if ((found.length >= 2 || strongSingle) && s >= 0.35) out.push({ turn, score: Math.round(s * 100) / 100, words: found });
		});
		return out.sort((a, b) => b.score - a.score);
	}
}
