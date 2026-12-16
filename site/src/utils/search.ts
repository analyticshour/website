// Site search (#55; docs/decisions/0003-site-search.md).
//
// EmDash keeps a full-text index per collection (SQLite FTS5, a table named
// _emdash_fts_<collection>) and its triggers keep that index current, imports
// included. This file only reads it, with a ranking of our own, because
// EmDash's search can't show where in a transcript a match is and doesn't know
// about topics or guests.
//
// The index is EmDash's internal table, so its layout can change when the
// emdash package is upgraded. test/search.test.ts builds one with the installed
// version and runs these queries on it; `npm run build` runs it.
//
// No imports, so that test can load this file in plain Node.

/** Runs one read-only statement. In the Worker: D1. In the test: node:sqlite. */
export type Query = <T>(sql: string, params?: (string | number)[]) => Promise<T[]>;

export const PAGE_SIZE = 20;
const MAX_QUERY_LENGTH = 200;
const MAX_WORDS = 12;
/** How close together the words of a query must be in a transcript. */
const NEAR_WORDS = 20;
const SNIPPET_WORDS = 28;

const EPISODES_INDEX = "_emdash_fts_episodes";
const PAGES_INDEX = "_emdash_fts_pages";
/** bm25 weights: a match in the title counts far more than one in a transcript. */
const EPISODE_WEIGHTS: Record<string, number> = { title: 10, show_notes: 3, transcript: 0.3 };
const PAGE_WEIGHTS: Record<string, number> = { title: 10, content: 1 };
/** The topic form's thank-you page. */
const PAGES_LEFT_OUT = ["propose-a-topic-confirmation"];

/** Ways to say the same thing. Any one finds the others; lower case, no punctuation. */
const SYNONYMS = [
	["mmm", "media mix modeling", "media mix model", "marketing mix modeling", "marketing mix model"],
	["imposter", "impostor"],
	["ab testing", "a b testing", "ab test", "a b test", "ab tests", "a b tests"],
].map((group) => group.map((s) => s.split(" ")));

const SMALL_WORDS = new Set(
	"a an and are as at be by did do does for from how in is it of on or that the this to was what when where who why with".split(" "),
);

/** EmDash's index isn't there (search is off for the collection) or isn't laid out as expected. */
export class SearchUnavailableError extends Error {}

/** Lower-case words, split as the index splits them. "Moe's" is "moe". */
export function words(text: string): string[] {
	return (text.normalize("NFC").toLowerCase().replace(/['’]s\b/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, MAX_WORDS);
}

/** Where `part` starts in `list` as a run of whole words, or -1. */
function indexOfRun(list: string[], part: string[]): number {
	for (let i = 0; i + part.length <= list.length; i++) if (part.every((w, j) => list[i + j] === w)) return i;
	return -1;
}

/** The query's words, and the same query with each synonym put in. */
function variants(query: string[]): string[][] {
	const all = [query];
	for (const group of SYNONYMS) {
		// The longest wording first, so "media mix modeling" isn't read as "media mix model".
		const found = [...group].sort((a, b) => b.length - a.length).find((s) => indexOfRun(query, s) >= 0);
		if (!found) continue;
		const at = indexOfRun(query, found);
		for (const other of group) if (other !== found) all.push([...query.slice(0, at), ...other, ...query.slice(at + found.length)]);
	}
	return all;
}

/**
 * FTS5 expressions for a query. Every word is letters and digits only, and
 * quoted, so nothing a visitor types can be FTS5 syntax.
 */
export function matchExpressions(query: string[]): { phrase: string; all: string; near: string; split: string; any: string } {
	const quote = (w: string) => `"${w}"`;
	const each = variants(query).map((v) => {
		const main = v.filter((w) => !SMALL_WORDS.has(w));
		const list = (main.length ? main : v).map(quote);
		return {
			phrase: quote(v.join(" ")),
			all: `(${list.join(" AND ")})`,
			near: list.length > 1 ? `NEAR(${list.join(" ")}, ${NEAR_WORDS})` : list[0],
			// Every word somewhere, at least one of them in the title: a guest and a subject.
			split: `((title : (${list.join(" OR ")})) AND (${list.join(" AND ")}))`,
			any: list.join(" OR "),
		};
	});
	const join = (key: "phrase" | "all" | "near" | "split" | "any") => [...new Set(each.map((e) => e[key]))].join(" OR ");
	return { phrase: join("phrase"), all: join("all"), near: join("near"), split: join("split"), any: join("any") };
}

/** The number in "300", "#300" or "episode 300". */
export function episodeNumber(query: string): number | null {
	const m = /^\s*(?:episode|ep\.?)?\s*#?\s*(\d{1,4})\s*$/i.exec(query);
	return m ? Number(m[1]) : null;
}

/** The original's number in a rebroadcast's title, "#126 (Rebroadcast): …". */
export function rebroadcastOf(title: string): number | null {
	const m = /^#0*(\d+)\s*\(Rebroadcast\)/i.exec(title);
	return m ? Number(m[1]) : null;
}

export type SnippetPart = { text: string; hit: boolean };
const HIT_START = "\u0002";
const HIT_END = "\u0003";

/** SQLite's snippet() text, cut into plain and matched parts. */
function snippetParts(text: string): SnippetPart[] {
	return text
		.replace(/\s+/g, " ")
		.split(HIT_START)
		.flatMap((piece, i) => {
			if (i === 0) return [{ text: piece, hit: false }];
			const [hit, ...rest] = piece.split(HIT_END);
			return [
				{ text: hit, hit: true },
				{ text: rest.join(""), hit: false },
			];
		})
		.filter((p) => p.text);
}

/**
 * The index's columns, in their stored order. The order depends on when each
 * field was added (staging's differs from a new site's), and bm25() and
 * snippet() take columns by position, so it is always looked up.
 */
async function indexColumns(query: Query, table: string, needed: string[]): Promise<string[]> {
	const columns = (await query<{ name: string }>("SELECT name FROM pragma_table_info(?1) ORDER BY cid", [table])).map((c) => c.name);
	if (!columns.length) throw new SearchUnavailableError(`${table} doesn't exist: search is off for the collection`);
	const missing = ["id", ...needed].filter((c) => !columns.includes(c));
	if (missing.length) throw new SearchUnavailableError(`${table} has no column ${missing.join(", ")}`);
	return columns;
}

const bm25 = (table: string, columns: string[], weights: Record<string, number>) =>
	`bm25("${table}", ${columns.map((c) => weights[c] ?? 0).join(", ")})`;

async function snippets(query: Query, table: string, columns: string[], column: string, match: string, ids: string[]): Promise<Map<string, SnippetPart[]>> {
	if (!ids.length) return new Map();
	const rows = await query<{ id: string; snippet: string | null }>(
		`SELECT id, snippet("${table}", ${columns.indexOf(column)}, char(2), char(3), '…', ${SNIPPET_WORDS}) AS snippet
		FROM "${table}" WHERE "${table}" MATCH ?1 AND id IN (SELECT value FROM json_each(?2))`,
		[`${column} : (${match})`, JSON.stringify(ids)],
	);
	return new Map(rows.filter((r) => r.snippet).map((r) => [r.id, snippetParts(r.snippet!)]));
}

type EpisodeRow = {
	id: string;
	slug: string | null;
	title: string;
	episode_number: number | null;
	legacy_path: string | null;
	published_at: string | null;
	score: number | null;
	in_title: number;
	in_notes: number;
	in_transcript: number;
	near_transcript: number;
	term: string | null;
};

export type EpisodeHit = Pick<EpisodeRow, "id" | "slug" | "title" | "episode_number" | "legacy_path" | "published_at"> & {
	snippet: SnippetPart[];
	snippetFrom: "transcript" | "notes" | null;
	/** The same episode aired again; shown under the original. */
	rebroadcasts: Pick<EpisodeRow, "id" | "slug" | "title" | "legacy_path" | "published_at">[];
};

export type EpisodeResults = { total: number; page: number; pages: number; hits: EpisodeHit[] };

/** Published, not in the trash, and not dated in the future, whatever the status says. */
const isOut = (table: string) =>
	`${table}.status = 'published' AND ${table}.deleted_at IS NULL AND (${table}.published_at IS NULL OR julianday(${table}.published_at) <= julianday('now'))`;

/**
 * Published episodes matching a query, none dated in the future, best first:
 *   4  the episode with that number
 *   3  title or guest
 *   2  topic or description (show notes), or title and description together
 *   1  the words together in the transcript
 *   0  the words near each other in the transcript
 *  -1  some words in the title and the rest anywhere
 * then by bm25; words nearly every episode uses score nothing, and those
 * episodes come newest first. A rebroadcast goes under its original when both
 * match; alone, its title says it is one.
 */
export async function searchEpisodes(query: Query, q: string, page = 1): Promise<EpisodeResults> {
	const text = q.slice(0, MAX_QUERY_LENGTH);
	const terms = words(text);
	if (!terms.length) return { total: 0, page: 1, pages: 0, hits: [] };
	const [columns, labels, [state]] = await Promise.all([
		indexColumns(query, EPISODES_INDEX, Object.keys(EPISODE_WEIGHTS)),
		// The guests taxonomy comes with #50; until then only topics match here.
		// Entries are tagged by translation_group, not id (the same while the site has one language).
		query<{ id: string; label: string }>("SELECT translation_group AS id, label FROM taxonomies WHERE name IN ('topics', 'guests')"),
		// EmDash makes the index first and fills it after: it can be there and empty.
		query<{ empty: number }>(
			`SELECT NOT EXISTS (SELECT 1 FROM "${EPISODES_INDEX}") AND EXISTS (SELECT 1 FROM ec_episodes e WHERE ${isOut("e")}) AS empty`,
		).catch(() => [{ empty: 0 }]), // no such table: indexColumns says so
	]);
	if (state?.empty) throw new SearchUnavailableError(`${EPISODES_INDEX} is empty: filling it failed`);
	const { phrase, all, near, split, any } = matchExpressions(terms);
	const termIds = labels.filter((t) => indexOfRun(words(t.label), terms) >= 0).map((t) => t.id);

	const match = `"${EPISODES_INDEX}" MATCH`;
	const rows = await query<EpisodeRow>(
		`WITH matched AS MATERIALIZED (
			SELECT id, ${bm25(EPISODES_INDEX, columns, EPISODE_WEIGHTS)} AS score FROM "${EPISODES_INDEX}" WHERE ${match} ?1
		), tagged AS MATERIALIZED (
			SELECT x.id, min(t.name) AS term FROM content_taxonomies ct
				JOIN taxonomies t ON t.translation_group = ct.taxonomy_id JOIN ec_episodes x ON x.translation_group = ct.entry_id
			WHERE ct.collection = 'episodes' AND ct.taxonomy_id IN (SELECT value FROM json_each(?2)) GROUP BY x.id
		), found AS (
			SELECT id FROM matched UNION SELECT id FROM tagged UNION SELECT id FROM ec_episodes WHERE episode_number = ?3
		)
		SELECT e.id, e.slug, e.title, e.episode_number, e.legacy_path, e.published_at, matched.score, tagged.term,
			e.id IN (SELECT id FROM "${EPISODES_INDEX}" WHERE ${match} ?4) AS in_title,
			e.id IN (SELECT id FROM "${EPISODES_INDEX}" WHERE ${match} ?5) AS in_notes,
			e.id IN (SELECT id FROM "${EPISODES_INDEX}" WHERE ${match} ?6) AS in_transcript,
			e.id IN (SELECT id FROM "${EPISODES_INDEX}" WHERE ${match} ?7) AS near_transcript
		FROM found JOIN ec_episodes e ON e.id = found.id
			LEFT JOIN matched ON matched.id = e.id LEFT JOIN tagged ON tagged.id = e.id
		WHERE ${isOut("e")}`,
		[
			`({title show_notes} : (${phrase} OR ${all})) OR (transcript : (${phrase} OR ${near})) OR ${split}`,
			JSON.stringify(termIds),
			episodeNumber(text) ?? -1,
			`title : (${phrase} OR ${all})`,
			`{title show_notes} : (${phrase} OR ${all})`,
			`transcript : (${phrase})`,
			`transcript : (${near})`,
		],
	);

	const number = episodeNumber(text);
	const ranked = rows.map((row) => ({
		row,
		tier:
			number !== null && row.episode_number === number ? 4
			: row.in_title || row.term === "guests" ? 3
			: row.in_notes || row.term === "topics" ? 2
			: row.in_transcript ? 1
			: row.near_transcript ? 0
			: -1,
		// bm25() is negative, better further from 0.
		score: Math.round((row.score ?? 0) * 100),
		rebroadcasts: [] as EpisodeRow[],
	}));
	const originals = new Map(ranked.filter((r) => r.row.episode_number !== null).map((r) => [r.row.episode_number, r]));
	const groups = ranked.filter((r) => {
		const of = rebroadcastOf(r.row.title);
		const original = of === null ? undefined : originals.get(of);
		if (!original) return true;
		original.rebroadcasts.push(r.row);
		// The pair ranks by whichever matches better.
		if (r.tier > original.tier || (r.tier === original.tier && r.score < original.score)) Object.assign(original, { tier: r.tier, score: r.score });
		return false;
	});
	groups.sort(
		(a, b) =>
			b.tier - a.tier ||
			a.score - b.score ||
			(b.row.published_at ?? "").localeCompare(a.row.published_at ?? "") ||
			a.row.id.localeCompare(b.row.id),
	);

	const pages = Math.ceil(groups.length / PAGE_SIZE);
	const current = Math.min(Math.max(1, Math.trunc(page) || 1), Math.max(1, pages));
	const shown = groups.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
	const ids = shown.map((r) => r.row.id);
	const [fromTranscript, fromNotes] = await Promise.all([
		snippets(query, EPISODES_INDEX, columns, "transcript", `${phrase} OR ${near}`, ids),
		snippets(query, EPISODES_INDEX, columns, "show_notes", `${phrase} OR ${all}`, ids),
	]);
	// The words are apart: show where some of them are, the show notes first.
	const without = () => shown.filter((r) => r.tier < 4 && !fromTranscript.has(r.row.id) && !fromNotes.has(r.row.id)).map((r) => r.row.id);
	for (const [id, parts] of await snippets(query, EPISODES_INDEX, columns, "show_notes", any, without())) fromNotes.set(id, parts);
	for (const [id, parts] of await snippets(query, EPISODES_INDEX, columns, "transcript", any, without())) fromTranscript.set(id, parts);
	return {
		total: groups.length,
		page: current,
		pages,
		hits: shown.map(({ row, rebroadcasts }) => {
			const transcript = fromTranscript.get(row.id);
			const notes = fromNotes.get(row.id);
			return {
				id: row.id,
				slug: row.slug,
				title: row.title,
				episode_number: row.episode_number,
				legacy_path: row.legacy_path,
				published_at: row.published_at,
				snippet: transcript ?? notes ?? [],
				snippetFrom: transcript ? "transcript" : notes ? "notes" : null,
				rebroadcasts,
			};
		}),
	};
}

export type PageHit = { slug: string; title: string; inTitle: boolean; snippet: SnippetPart[] };

/** The site's other pages (About, FAQ, …) matching a query, at most three. */
export async function searchPages(query: Query, q: string): Promise<PageHit[]> {
	const terms = words(q.slice(0, MAX_QUERY_LENGTH));
	if (!terms.length) return [];
	const columns = await indexColumns(query, PAGES_INDEX, Object.keys(PAGE_WEIGHTS));
	const { phrase, all } = matchExpressions(terms);
	const rows = await query<{ id: string; slug: string; title: string; in_title: number }>(
		`WITH matched AS MATERIALIZED (
			SELECT id, ${bm25(PAGES_INDEX, columns, PAGE_WEIGHTS)} AS score FROM "${PAGES_INDEX}" WHERE "${PAGES_INDEX}" MATCH ?1
		)
		SELECT p.id, p.slug, p.title, p.id IN (SELECT id FROM "${PAGES_INDEX}" WHERE "${PAGES_INDEX}" MATCH ?2) AS in_title
		FROM matched JOIN ec_pages p ON p.id = matched.id
		WHERE p.status = 'published' AND p.deleted_at IS NULL AND p.slug NOT IN (SELECT value FROM json_each(?3))
		ORDER BY in_title DESC, matched.score LIMIT 3`,
		[`${phrase} OR ${all}`, `title : (${phrase} OR ${all})`, JSON.stringify(PAGES_LEFT_OUT)],
	);
	const found = await snippets(query, PAGES_INDEX, columns, "content", `${phrase} OR ${all}`, rows.map((r) => r.id));
	return rows.map((r) => ({ slug: r.slug, title: r.title, inTitle: !!r.in_title, snippet: found.get(r.id) ?? [] }));
}
