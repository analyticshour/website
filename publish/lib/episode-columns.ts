// The episode columns of the admin's Links and Last Calls lists (#111; decision
// 0002, the fourth exception): copies of the episode's number, title and date on
// each link and Last Call, and of the attached links' titles on each Last Call.
// Only the admin lists use them; the public site doesn't read them.
//
// Shared by publish/refresh-episode-columns.ts (every record) and
// publish/episode.ts (the records it writes).
//
// They are written by SQL, and only these columns: no new revision, and the
// record's version and updated date stay, so it doesn't look edited. That is
// safe with EmDash 1.7.1 because a save in the admin starts from these columns
// when no unpublished change is waiting, and the list's search and sort read
// them directly. A record that does have an unpublished change keeps the copies
// that change was saved with: publishing it brings those back, and the next
// refresh puts them right.

import type { Run } from "./store.ts";

/** The copied fields per collection. Nothing else is ever written. */
export const COPIED = { links: ["episode_label", "episode_date"], last_calls: ["episode_label", "episode_date", "link_titles"] } as const;
export type Collection = keyof typeof COPIED;
export type Copies = Record<string, string | null>;
export type Entry = {
	collection: Collection;
	id: string;
	slug: string;
	/** Saved changes not yet published. */
	pending: boolean;
	have: Copies;
	want: Copies;
};
/** A record whose copies are out of date, and which of them. */
export type Change = Entry & { fields: string[] };

/** "#313: Title", as the site shows it (site/src/utils/episodes.ts), or just the title. */
export function episodeLabel(title: string | null, number: number | null): string | null {
	const t = title?.trim();
	if (!t) return number == null ? null : `#${number}`;
	return number == null ? t : `#${number}: ${t}`;
}
/** The publish date; for a scheduled episode, the date it is scheduled for; otherwise none. */
export function episodeDate(e: { status: string | null; published_at: string | null; scheduled_at: string | null }): string | null {
	const at = e.status === "published" ? e.published_at : e.status === "scheduled" ? e.scheduled_at : null;
	const t = Date.parse(at ?? "");
	return Number.isNaN(t) ? null : new Date(t).toISOString();
}

const same = (field: string, a: string | null, b: string | null) => (a || null) === (b || null) || (field === "episode_date" && !!a && !!b && Date.parse(a) === Date.parse(b));
export function changed(entries: Entry[]): Change[] {
	return entries.flatMap((e) => {
		const fields = COPIED[e.collection].filter((f) => !same(f, e.have[f], e.want[f]));
		return fields.length ? [{ ...e, fields }] : [];
	});
}

// In a reference, the link (or Last Call) is the relation's parent and what it points at the child.
const target = (relation: string) =>
	`(SELECT r.child_group FROM _emdash_content_references r JOIN _emdash_relations n ON n.id = r.relation_id WHERE n.slug = '${relation}' AND r.parent_group = x.translation_group)`;
/**
 * Records outside the trash with their episode (none if it is in the trash). An
 * episode that isn't live yet can hold its latest title in a draft revision, as
 * the admin shows it; a live one's unpublished changes don't count.
 */
const latest = (f: string) => `CASE WHEN json_type(d.data, '$.${f}') IS NULL THEN e.${f} ELSE json_extract(d.data, '$.${f}') END`;
const select = (collection: Collection) => `
SELECT x.id, x.slug, (x.draft_revision_id IS NOT NULL AND x.draft_revision_id IS NOT x.live_revision_id) AS pending,
	${COPIED[collection].map((f) => `x.${f}`).join(", ")},
	${collection === "links" ? `x.label, x.url, x.position, ${target("links_last_call")} AS call_group` : "x.translation_group"},
	${latest("title")} AS e_title, ${latest("episode_number")} AS e_number,
	e.status AS e_status, e.published_at AS e_published_at, e.scheduled_at AS e_scheduled_at
FROM ec_${collection} x
LEFT JOIN ec_episodes e ON e.translation_group = ${target(`${collection}_episode`)} AND e.deleted_at IS NULL
LEFT JOIN revisions d ON d.id = e.draft_revision_id AND e.status <> 'published'
WHERE x.deleted_at IS NULL
ORDER BY x.id`;

/** Every link and Last Call outside the trash: the copies it has, and those it should have. */
export async function readEntries(run: Run): Promise<Entry[]> {
	const text = (v: unknown) => (v == null ? null : String(v));
	const links = await run(select("links"), []);
	const calls = await run(select("last_calls"), []);

	// A Last Call's links in the order its box on the episode page has them.
	const attached = new Map<string, Record<string, unknown>[]>();
	for (const l of links) if (l.call_group) attached.set(String(l.call_group), [...(attached.get(String(l.call_group)) ?? []), l]);
	const position = (l: Record<string, unknown>) => (l.position == null ? Number.MAX_SAFE_INTEGER : Number(l.position));
	const titles = (group: string) =>
		(attached.get(group) ?? [])
			.sort((a, b) => position(a) - position(b))
			.map((l) => (text(l.label)?.trim() || text(l.url)?.trim()) ?? "")
			.filter(Boolean)
			.join("; ") || null;

	const entry = (collection: Collection, r: Record<string, unknown>): Entry => ({
		collection,
		id: String(r.id),
		slug: String(r.slug ?? r.id),
		pending: Boolean(r.pending),
		have: Object.fromEntries(COPIED[collection].map((f) => [f, text(r[f])])),
		want: {
			episode_label: episodeLabel(text(r.e_title), r.e_number == null ? null : Number(r.e_number)),
			episode_date: episodeDate({ status: text(r.e_status), published_at: text(r.e_published_at), scheduled_at: text(r.e_scheduled_at) }),
			...(collection === "last_calls" ? { link_titles: titles(String(r.translation_group)) } : {}),
		},
	});
	return [...links.map((r) => entry("links", r)), ...calls.map((r) => entry("last_calls", r))];
}

/** Writes the copies of these records, and nothing else. Safe to repeat. */
export async function writeCopies(run: Run, changes: Change[], perStatement = 500): Promise<void> {
	for (const collection of Object.keys(COPIED) as Collection[]) {
		const list = changes.filter((c) => c.collection === collection);
		const fields = COPIED[collection];
		for (let i = 0; i < list.length; i += perStatement) {
			const rows = list.slice(i, i + perStatement).map((c) => ({ id: c.id, ...c.want }));
			await run(
				`UPDATE ec_${collection} SET ${fields.map((f) => `${f} = j.${f}`).join(", ")}
				 FROM (SELECT json_extract(value, '$.id') AS id, ${fields.map((f) => `json_extract(value, '$.${f}') AS ${f}`).join(", ")} FROM json_each(?)) AS j
				 WHERE ec_${collection}.id = j.id AND ec_${collection}.deleted_at IS NULL`,
				[JSON.stringify(rows)],
			);
		}
	}
}
