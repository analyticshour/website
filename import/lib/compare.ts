// Compare two staged raw imports through the same mapping, episode by episode.
// Used by transform.ts --compare to write the "Changes vs ..." report section.

import { DatabaseSync } from "node:sqlite";
import { mapPost, isSkip, type Mapped, type Skip, type RawPost } from "./map-episode.ts";

export const SOURCE_QUERY = `SELECT slug, title, status, published_at, scheduled_at, content, enclosure, featured_image, seo_description,
	 (SELECT json_group_array(t.label) FROM content_taxonomies c JOIN taxonomies t ON t.id = c.taxonomy_id
	  WHERE c.collection = 'posts' AND c.entry_id = ec_posts.id AND t.name = 'tag') AS tags
	 FROM ec_posts WHERE deleted_at IS NULL ORDER BY COALESCE(published_at, scheduled_at), slug`;

export type Side = { rows: RawPost[]; results: (Mapped | Skip)[]; mediaByKey: Map<string, string> };

export function readSource(path: string, legacyPaths: Record<string, string>, now: number): Side {
	const db = new DatabaseSync(path, { readOnly: true });
	const rows = db.prepare(SOURCE_QUERY).all() as RawPost[];
	const mediaByKey = new Map(
		(db.prepare("SELECT storage_key, filename FROM media").all() as { storage_key: string; filename: string }[]).map((m) => [
			m.storage_key,
			m.filename,
		]),
	);
	db.close();
	return { rows, results: rows.map((r) => mapPost(r, legacyPaths, now)), mediaByKey };
}

/** Plain text of Portable Text, including the text inside raw HTML blocks. */
const ptText = (blocks: unknown): string =>
	Array.isArray(blocks)
		? blocks
				.map((b: any) =>
					b?._type === "htmlBlock" && typeof b.html === "string"
						? b.html.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim()
						: Array.isArray(b?.children)
							? b.children.map((c: any) => c?.text ?? "").join("")
							: "",
				)
				.join("\n")
		: "";

/** The featured image's original filename (media keys differ between imports). */
function featuredFile(raw: string | null, media: Map<string, string>): string | null {
	if (!raw) return null;
	try {
		const src: string = JSON.parse(raw)?.src ?? "";
		const key = src.split("/").pop() ?? "";
		return media.get(key) ?? key;
	} catch {
		return raw;
	}
}

/**
 * Portable Text with its random keys taken out, so two imports of the same
 * post compare equal: _key fields are dropped, and markDef keys (which spans
 * reference in `marks`) are replaced by their position in the block. Image
 * references become the image's original filename, since media keys differ
 * between imports.
 */
function normalizePT(blocks: unknown, media: Map<string, string>): string {
	if (!Array.isArray(blocks)) return JSON.stringify(blocks ?? null);
	const strip = (v: any, rename: Map<string, string>): any => {
		if (Array.isArray(v)) return v.map((x) => strip(x, rename));
		if (!v || typeof v !== "object") return v;
		const out: Record<string, any> = {};
		for (const [k, x] of Object.entries(v)) {
			if (k === "_key") continue;
			if ((k === "_ref" || k === "url") && typeof x === "string" && x.startsWith("/_emdash/api/media/file/")) {
				const key = x.split("/").pop() ?? "";
				out[k] = media.get(key) ?? key;
				continue;
			}
			out[k] = k === "marks" && Array.isArray(x) ? x.map((m) => rename.get(m) ?? m) : strip(x, rename);
		}
		return out;
	};
	return JSON.stringify(
		blocks.map((b: any) => {
			const rename = new Map<string, string>((b?.markDefs ?? []).map((d: any, i: number) => [d?._key, `m${i}`]));
			const nb = strip(b, rename);
			if (Array.isArray(nb.markDefs)) nb.markDefs = nb.markDefs.map((d: any, i: number) => ({ ...d, _key: `m${i}` }));
			return nb;
		}),
	);
}

/** Link targets in Portable Text, in order. */
function hrefs(blocks: unknown): string[] {
	if (!Array.isArray(blocks)) return [];
	return blocks.flatMap((b: any) => (Array.isArray(b?.markDefs) ? b.markDefs.filter((d: any) => d?._type === "link").map((d: any) => String(d.href)) : []));
}

/** Plain-text length of Portable Text, for the report. */
export const textLength = (blocks: unknown) => ptText(blocks).length;

export type EpisodeChange = { slug: string; label: string; changes: string[] };

const n = (x: number) => x.toLocaleString("en-US");

/** What differs, field by field, as short human-readable lines. */
function diffEpisode(a: Mapped, b: Mapped, fa: string | null, fb: string | null, ma: Map<string, string>, mb: Map<string, string>): string[] {
	const out: string[] = [];
	const scalar = (name: string, x: unknown, y: unknown) => {
		if ((x ?? null) !== (y ?? null)) out.push(`${name}: ${JSON.stringify(x ?? null)} → ${JSON.stringify(y ?? null)}`);
	};
	scalar("status", a.status, b.status);
	scalar("published", a.publishedAt, b.publishedAt);
	scalar("scheduled", a.scheduledAt, b.scheduledAt);
	scalar("title", a.data.title, b.data.title);
	scalar("episode_number", a.data.episode_number, b.data.episode_number);
	scalar("legacy_path", a.data.legacy_path, b.data.legacy_path);
	scalar("audio_url", a.data.audio_url, b.data.audio_url);
	scalar("photo_credit", a.data.photo_credit, b.data.photo_credit);
	scalar("transcript_source", a.data.transcript_source, b.data.transcript_source);
	scalar("SEO description", a.seoDescription, b.seoDescription);
	scalar("topics", a.topics.join(", "), b.topics.join(", "));
	if (a.info.seoDescriptionSource !== b.info.seoDescriptionSource && a.seoDescription === b.seoDescription)
		out.push(`Yoast description (left out): ${n(a.info.seoDescriptionSource.length)} → ${n(b.info.seoDescriptionSource.length)} chars`);
	for (const [name, x, y] of [
		["show notes", a.data.show_notes, b.data.show_notes],
		["transcript", a.data.transcript, b.data.transcript],
	] as const) {
		const tx = ptText(x);
		const ty = ptText(y);
		if (tx !== ty) out.push(`${name} text: ${n(tx.length)} → ${n(ty.length)} chars`);
		else if (normalizePT(x, ma) !== normalizePT(y, mb)) {
			const hx = hrefs(x);
			const hy = hrefs(y);
			const gone = hx.filter((h) => !hy.includes(h));
			const added = hy.filter((h) => !hx.includes(h));
			out.push(
				gone.length || added.length
					? `${name}: same text, links changed: ${[...gone.map((h) => `− ${h}`), ...added.map((h) => `+ ${h}`)].join(", ")}`
					: `${name}: same text, different formatting`,
			);
		}
	}
	if (a.info.linksCount !== b.info.linksCount) out.push(`links-list items: ${a.info.linksCount} → ${b.info.linksCount}`);
	const ia = a.info.issues.join("; ");
	const ib = b.info.issues.join("; ");
	if (ia !== ib) out.push(`parser issues: ${ia || "none"} → ${ib || "none"}`);
	if (fa !== fb) out.push(`featured image: ${fa ?? "none"} → ${fb ?? "none"}`);
	return out;
}

export function compareSources(before: Side, after: Side) {
	const key = (r: Mapped | Skip) => r.slug;
	const mapA = new Map(before.results.map((r) => [key(r), r]));
	const mapB = new Map(after.results.map((r) => [key(r), r]));
	const rawA = new Map(before.rows.map((r) => [r.slug, r]));
	const rawB = new Map(after.rows.map((r) => [r.slug, r]));

	const added: string[] = [];
	const removed: string[] = [];
	const nowImported: string[] = [];
	const nowSkipped: string[] = [];
	const changed: EpisodeChange[] = [];
	for (const [slug, b] of mapB) {
		const a = mapA.get(slug);
		if (!a) added.push(slug);
		else if (isSkip(a) && !isSkip(b)) nowImported.push(slug);
		else if (!isSkip(a) && isSkip(b)) nowSkipped.push(slug);
		else if (!isSkip(a) && !isSkip(b)) {
			const changes = diffEpisode(
				a,
				b,
				featuredFile(rawA.get(slug)?.featured_image ?? null, before.mediaByKey),
				featuredFile(rawB.get(slug)?.featured_image ?? null, after.mediaByKey),
				before.mediaByKey,
				after.mediaByKey,
			);
			const ra = rawA.get(slug);
			const rb = rawB.get(slug);
			if (ra && rb && (ra.status !== rb.status || ra.published_at !== rb.published_at || ra.scheduled_at !== rb.scheduled_at)) {
				const when = (r: RawPost) => `${r.status}${r.published_at ? ` (published ${r.published_at})` : ""}${r.scheduled_at ? ` (scheduled ${r.scheduled_at})` : ""}`;
				changes.unshift(`source status: ${when(ra)} → ${when(rb)}`);
			}
			if (changes.length) changed.push({ slug, label: b.data.title, changes });
		}
	}
	for (const slug of mapA.keys()) if (!mapB.has(slug)) removed.push(slug);
	return { added, removed, nowImported, nowSkipped, changed, mapA, mapB };
}
