// Propose a kind for each link, with a confidence.
// docs/requirements/last-calls-and-link-types.md, sections 2 and 3.
//
// Evidence, strongest first:
//   1. a parenthetical in the label: "(Book) …", "… (WSJ article)", "[Video] …"
//   2. the transcript around the mention: "this book", "a podcast I listen to"
//   3. the fetched page: og:type, title, site; a PDF is a paper
//   4. the site alone (youtube.com, imdb.com…): never enough for high
import type { Confidence } from "./segment.ts";

export const KINDS = ["Book", "Movie", "Article", "Video", "Podcast", "Paper/Research", "Tool/Software", "Website", "Course", "Event", "Person", "Organization", "Other"] as const;
export type Kind = (typeof KINDS)[number];

/** Type words as they appear in parentheticals, longest first. TV has no kind: Other. */
const TYPE_WORDS: [RegExp, Kind][] = [
	[/\bshort stor(?:y|ies)\b/, "Book"],
	[/\b(?:audio ?book|e-?book|books?|novel|novella|paperback|memoir)\b/, "Book"],
	[/\b(?:tv (?:show|series)|netflix series|hulu series|tv|television)\b/, "Other"],
	[/\b(?:movie|film|documentary|docu-?series|docuseries)\b/, "Movie"],
	[/\b(?:white ?paper|academic paper|research paper|paper|study|research|report|thesis)\b/, "Paper/Research"],
	[/\b(?:podcast(?: episode)?)\b/, "Podcast"],
	[/\b(?:ted ?x? talk|talk|presentation|keynote|youtube(?: video| channel)?|video|videos|vlog)\b/, "Video"],
	[/\b(?:blog posts?|blog|posts?|articles?|newsletter|substack|op-?ed|essay|column|piece|thread|tweet)\b/, "Article"],
	[/\b(?:online course|course|class|mooc|tutorial|bootcamp|certification)\b/, "Course"],
	[/\b(?:conference|conferences|event|meetup|summit|webinar|workshop|festival)\b/, "Event"],
	[/\b(?:r package|python package|package|library|app|apps|tool|software|plugin|plug-in|extension|platform|game)\b/, "Tool/Software"],
	[/\b(?:website|web site|site|wiki|wikipedia|page)\b/, "Website"],
];

export type Paren = {
	kind: Kind | null;
	/** What's left once the type word is removed: the source ("WSJ", "Udemy", "Hulu"). */
	source: string | null;
	raw: string;
	where: "prefix" | "suffix";
	/** The label with the parenthetical rewritten: type word stripped, source kept as a suffix. */
	label: string;
};

const PREFIX = /^\s*[[(]([^\])]{1,40})[\])]\s+/;
const SUFFIX = /\s*[[(]([^\])]{1,50})[\])]\s*[.,;:]?\s*$/;

function typeOf(s: string): { kind: Kind; rest: string } | null {
	const low = s.toLowerCase();
	for (const [re, kind] of TYPE_WORDS) {
		const m = low.match(re);
		if (!m || m.index === undefined) continue;
		// Wikipedia names a source as well as a kind.
		if (/wikipedia/.test(low)) return { kind, rest: "Wikipedia" };
		const rest = (s.slice(0, m.index) + s.slice(m.index + m[0].length))
			.replace(/[’']s\b/g, "")
			.replace(/\b(?:from|on|by|the|a|an|of|and|via|companion|short|online|quick|great|related|old|recent|new|full|free)\b/gi, " ")
			.replace(/[^\p{L}\p{N}&.+ -]/gu, " ")
			.replace(/\s+/g, " ")
			.trim();
		return { kind, rest };
	}
	return null;
}

/** The label's parenthetical, if it names a kind. The item text as written, before the importer stripped anything. */
export function parenthetical(item: string): Paren | null {
	for (const where of ["prefix", "suffix"] as const) {
		const m = item.match(where === "prefix" ? PREFIX : SUFFIX);
		if (!m || m.index === undefined) continue;
		const t = typeOf(m[1]);
		if (!t) continue;
		const base = where === "prefix" ? item.slice(m[0].length) : item.slice(0, m.index);
		const source = t.rest && t.rest.length <= 40 ? t.rest : null;
		return { kind: t.kind, source, raw: m[1], where, label: source ? `${base.trim()} (${source})` : base.trim() };
	}
	return null;
}

export type Evidence = { kind: Kind; from: "parenthetical" | "transcript" | "page" | "site" | "label"; strength: number; what: string };

/** Kind words spoken near the mention. Nouns count; verbs ("reading", "watched") count less. */
const SPOKEN: [RegExp, Kind, number][] = [
	[/\b(?:book|books|novel|memoir|author|chapter|audiobook|short story)\b/, "Book", 2],
	[/\b(?:read(?:ing)? (?:this|a|the)|i(?:'ve| have)? (?:just )?(?:read|finished))\b/, "Book", 1],
	[/\b(?:movie|film|documentary|docuseries)\b/, "Movie", 2],
	[/\b(?:podcast|podcasts|episode)\b/, "Podcast", 2],
	[/\b(?:listen(?:ing)? to)\b/, "Podcast", 1],
	[/\b(?:article|blog post|blog|post|newsletter|substack|op-?ed|essay|wrote a piece|piece)\b/, "Article", 2],
	[/\b(?:video|youtube|youtuber|ted talk|talk|keynote|presentation|channel)\b/, "Video", 2],
	[/\b(?:watch(?:ed|ing)?)\b/, "Video", 1],
	[/\b(?:paper|study|research|white paper|journal)\b/, "Paper/Research", 2],
	[/\b(?:course|class|curriculum|certificate)\b/, "Course", 2],
	[/\b(?:conference|summit|meetup|event|webinar|workshop)\b/, "Event", 2],
	[/\b(?:tool|app|software|package|library|plugin|extension|platform|open source|github)\b/, "Tool/Software", 2],
	[/\b(?:website|site|web site|wiki)\b/, "Website", 2],
];

/** Kind words within ~150 characters of where the link's words appear in the turn. */
export function spokenEvidence(text: string, found: string[]): Evidence[] {
	const low = text.toLowerCase();
	const spots = found
		.map((w) => low.indexOf(w.split("~").at(-1)!))
		.filter((i) => i >= 0);
	if (!spots.length) return [];
	const from = Math.max(0, Math.min(...spots) - 150);
	const to = Math.min(low.length, Math.max(...spots) + 150);
	const win = low.slice(from, to);
	const best = new Map<Kind, Evidence>();
	for (const [re, kind, strength] of SPOKEN) {
		const m = win.match(re);
		if (!m) continue;
		const have = best.get(kind);
		if (!have || have.strength < strength) best.set(kind, { kind, from: "transcript", strength, what: `"${m[0]}" near the mention` });
	}
	return [...best.values()];
}

export type Page = {
	contentType?: string;
	title?: string;
	ogType?: string;
	siteName?: string;
	finalUrl?: string;
	/** Wikipedia: the page has a birth date, so its subject is a person. */
	born?: boolean;
};

/** Site-only hints (never enough for high on their own). */
const SITES: [RegExp, Kind][] = [
	[/(^|\.)(youtube\.com|youtu\.be|vimeo\.com|ted\.com|wistia\.com)$/, "Video"],
	[/(^|\.)(imdb\.com|netflix\.com|letterboxd\.com|rottentomatoes\.com)$/, "Movie"],
	[/(^|\.)(goodreads\.com|oreilly\.com|manning\.com|packtpub\.com|bookshop\.org|penguinrandomhouse\.com)$/, "Book"],
	[/(^|\.)(arxiv\.org|ssrn\.com|doi\.org|nber\.org|researchgate\.net|jstor\.org|nature\.com|sciencedirect\.com|acm\.org|ieee\.org|pnas\.org|plos\.org|scholar\.google\.com)$/, "Paper/Research"],
	[/(^|\.)(github\.com|cran\.r-project\.org|pypi\.org|npmjs\.com|chrome\.google\.com|chromewebstore\.google\.com|apps\.apple\.com|play\.google\.com|addons\.mozilla\.org|shinyapps\.io)$/, "Tool/Software"],
	[/(^|\.)(coursera\.org|udemy\.com|edx\.org|datacamp\.com|udacity\.com|linkedin\.com\/learning|khanacademy\.org)$/, "Course"],
	[/(^|\.)(podcasts\.apple\.com|itunes\.apple\.com|libsyn\.com|simplecast\.com|overcast\.fm|pod\.link|podbean\.com|megaphone\.fm|npr\.org\/podcasts|pca\.st|buzzsprout\.com|transistor\.fm)$/, "Podcast"],
	[/(^|\.)(medium\.com|substack\.com|hbr\.org|nytimes\.com|wsj\.com|theatlantic\.com|washingtonpost\.com|economist\.com|wired\.com|theguardian\.com|forbes\.com|fivethirtyeight\.com|vox\.com|bloomberg\.com|fs\.blog|farnamstreetblog\.com|towardsdatascience\.com)$/, "Article"],
	[/(^|\.)(eventbrite\.com|meetup\.com|lu\.ma)$/, "Event"],
];

export function siteEvidence(url: string): Evidence[] {
	if (/^\/\d{4}\/\d{2}\/\d{2}\/[^/]+\/?$/.test(url) || /^https?:\/\/(?:www\.)?analyticshour\.io\/\d{4}\//.test(url))
		return [{ kind: "Podcast", from: "page", strength: 3, what: "links to an Analytics Power Hour episode" }];
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return [];
	}
	const host = u.hostname.replace(/^www\./, "");
	const out: Evidence[] = [];
	for (const [re, kind] of SITES) if (re.test(host)) out.push({ kind, from: "site", strength: 1, what: `site ${host}` });
	if (/(^|\.)amazon\.[a-z.]+$/.test(host) && /\/(dp|gp\/product)\//.test(u.pathname)) out.push({ kind: "Book", from: "site", strength: 1, what: "Amazon product page" });
	if (/(^|\.)open\.spotify\.com$/.test(host) && /^\/(episode|show)\//.test(u.pathname)) out.push({ kind: "Podcast", from: "site", strength: 1, what: "Spotify episode/show" });
	if (/\.pdf$/i.test(u.pathname)) out.push({ kind: "Paper/Research", from: "site", strength: 1, what: "PDF URL" });
	return out;
}

export function pageEvidence(p: Page | null): Evidence[] {
	if (!p) return [];
	const out: Evidence[] = [];
	const og = (p.ogType ?? "").toLowerCase();
	if (/pdf/i.test(p.contentType ?? "")) out.push({ kind: "Paper/Research", from: "page", strength: 2, what: "the page is a PDF" });
	if (og === "book" || og === "books.book") out.push({ kind: "Book", from: "page", strength: 2, what: `og:type ${og}` });
	else if (og === "video.movie") out.push({ kind: "Movie", from: "page", strength: 2, what: `og:type ${og}` });
	else if (og === "video.episode" || og === "video.tv_show") out.push({ kind: "Other", from: "page", strength: 2, what: `og:type ${og} (TV)` });
	else if (og.startsWith("video")) out.push({ kind: "Video", from: "page", strength: 2, what: `og:type ${og}` });
	else if (og === "music.song" || og === "music.album") out.push({ kind: "Other", from: "page", strength: 2, what: `og:type ${og}` });
	else if (og === "article") out.push({ kind: "Article", from: "page", strength: 1, what: "og:type article" });
	const t = `${p.title ?? ""} | ${p.siteName ?? ""}`.toLowerCase();
	const TITLE: [RegExp, Kind][] = [
		[/amazon\.com: books|: books$|\bpaperback\b|\bhardcover\b|kindle edition|\bisbn\b|\(book\)|a novel\b/, "Book"],
		[/\bpodcast\b|\bepisode \d+|\bep\. ?\d+/, "Podcast"],
		[/\b(?:conference|summit|meetup)\b|\b20\d\d\b.*\b(?:event|tickets|register)\b/, "Event"],
		[/\bcourse\b|\bonline class\b|\bcertificate program\b/, "Course"],
		[/\bwhite ?paper\b|\bworking paper\b|\bjournal of\b|\bproceedings\b/, "Paper/Research"],
		[/ - youtube$|\| ted talk|\bted talk\b/, "Video"],
		[/\(\d{4}\) - imdb|\bimdb\b|\bdocumentary\b/, "Movie"],
		[/\bnewsletter\b|\bsubstack\b|\bblog\b/, "Article"],
		[/\bgithub\b|\bdownload\b.*\bapp\b|\bapp store\b|\bchrome web store\b|\bopen.source\b/, "Tool/Software"],
	];
	for (const [re, kind] of TITLE) if (re.test(t)) out.push({ kind, from: "page", strength: 2, what: `page title "${(p.title ?? "").slice(0, 70)}"` });
	return out;
}

const ORG_WORDS = /\b(?:analytics|media|group|inc|llc|ltd|labs?|agency|network|association|university|institute|conference|summit|podcast|community|club|hub|slack|company|data|digital|interactive|studio|software|science|bananas)\b/i;
/** Home pages of software, not of a company. */
const TOOL_HOSTS = /(?:^|\.)(?:python\.org|r-project\.org|apache\.org|pydata\.org|tensorflow\.org|mysql\.com|sqlite\.org|java\.com|docker\.com|tidyverse\.org|webkit\.org|regex101\.com|workona\.com|goblin\.tools|coolors\.co|knime\.com)$|^(?:shiny\.rstudio|colab\.research\.google|datastudio\.google)\.com$/;
/** "Adam Greco", "Dr. Debbie Berebichez": two or three capitalized words, no company words. */
export function looksLikePerson(label: string): boolean {
	const l = label.replace(/^(?:dr|prof)\.?\s+/i, "").trim();
	return /^\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}.'’-]*){1,2}$/u.test(l) && !ORG_WORDS.test(l);
}

/**
 * What the URL's shape says with the label and page title: a profile is a
 * Person, a site's home page an Organization (Person when the label is a
 * person's name), a Wikipedia page goes by its subject.
 */
export function structuralEvidence(url: string, label: string, page: Page | null, inLastCall = false): Evidence[] {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		return [];
	}
	const host = u.hostname.replace(/^www\./, "");
	const path = u.pathname.replace(/\/+$/, "");
	const title = (page?.title ?? "").toLowerCase();
	const named = label
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.some((w) => w.length >= 4 && title.includes(w));
	const person = looksLikePerson(label);
	const out: Evidence[] = [];
	const add = (kind: Kind, from: Evidence["from"], strength: number, what: string) => out.push({ kind, from, strength, what });

	if (/(^|\.)wikipedia\.org$/.test(host)) {
		if (page?.born) {
			add("Person", "page", 3, "Wikipedia page about a person (has a birth date)");
			if (person) add("Person", "label", 1, "the label is a person's name");
		} else if (page) {
			add("Article", "page", 2, "Wikipedia page, not about a person");
			add("Article", "site", 1, "site wikipedia.org");
		} else add("Article", "site", 1, "site wikipedia.org");
		return out;
	}
	const profile =
		/(^|\.)linkedin\.com$/.test(host) ? (/^\/in\//.test(path) ? "Person" : /^\/(company|school)\//.test(path) ? "Organization" : null)
		: /(^|\.)(twitter|x)\.com$/.test(host) && /^\/[A-Za-z0-9_]{1,15}$/.test(path) && !/^\/(home|search|hashtag|i)$/.test(path) ? (!person && ORG_WORDS.test(label) ? "Organization" : "Person")
		: /(^|\.)(medium|substack)\.com$/.test(host) && path === "" ? "Person"
		: null;
	if (profile) {
		add(profile, "site", 2, `profile page (${host}${path})`);
		if (profile === "Person" && person) add("Person", "label", 2, "the label is a person's name");
		// "@staceygoers" may be anyone's or a company's account: no second source for it.
		else if (named && !/(^|\.)(twitter|x)\.com$/.test(host)) add(profile, "page", 1, "the page title names it");
		return out;
	}
	if (path === "" && TOOL_HOSTS.test(host)) {
		add("Tool/Software", "site", 2, "home page of a piece of software");
		add("Tool/Software", "label", 1, "known software");
		return out;
	}
	if (path === "" && !/(^|\.)(youtube|medium|substack|github|amazon)\./.test(host)) {
		if (person) add("Person", "label", 2, "a home page labelled with a person's name");
		else {
			// Home pages are usually companies. But one recommended as a Last Call
			// is often the site itself ("Congestion Pricing Tracker"), and a blog
			// or a name that is a domain says nothing about a company.
			const siteItself = (inLastCall && !ORG_WORDS.test(label)) || /\bblog\b/i.test(`${label} ${host}`) || /^[\w-]+\.[a-z]{2,6}$/i.test(label.trim());
			add("Organization", "site", siteItself ? 2 : 1, "a site's home page");
			if (named && !siteItself) add("Organization", "page", 2, "the page title names it");
		}
	}
	return out;
}

export type Proposal = { kind: Kind; confidence: Confidence; disagree: boolean; evidence: Evidence[] };

/**
 * Combine. A parenthetical is ground truth: high, flagged when strong evidence
 * disagrees. Otherwise high needs two kinds of evidence agreeing, at least one
 * of them not the site alone, and nothing strong against it.
 */
export function propose(paren: Paren | null, ev: Evidence[]): Proposal {
	const all = paren?.kind ? [{ kind: paren.kind, from: "parenthetical" as const, strength: 5, what: `"(${paren.raw})" in the label` }, ...ev] : ev;
	const score = new Map<Kind, { s: number; froms: Set<string> }>();
	for (const e of all) {
		const x = score.get(e.kind) ?? { s: 0, froms: new Set<string>() };
		x.s += e.strength;
		x.froms.add(e.from);
		score.set(e.kind, x);
	}
	const ranked = [...score.entries()].sort((a, b) => b[1].s - a[1].s);
	if (paren?.kind) {
		const against = ranked.filter(([k, v]) => k !== paren.kind && v.s >= 2 && [...v.froms].some((f) => f !== "site"));
		return { kind: paren.kind, confidence: "high", disagree: against.length > 0, evidence: all };
	}
	if (!ranked.length) return { kind: "Other", confidence: "low", disagree: false, evidence: [] };
	const [kind, top] = ranked[0];
	const second = ranked[1];
	const disagree = !!second && second[1].s >= 2 && second[1].s >= top.s - 1;
	const nonSite = [...top.froms].filter((f) => f !== "site");
	let confidence: Confidence = "low";
	if (top.froms.size >= 2 && nonSite.length >= 1 && !disagree) confidence = "high";
	else if (nonSite.length >= 1) confidence = "medium";
	else if (top.s >= 2) confidence = "medium"; // two site hints, e.g. Amazon product page and a site rule
	return { kind, confidence: disagree && confidence === "high" ? "medium" : confidence, disagree, evidence: all };
}
