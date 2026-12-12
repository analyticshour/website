// Media for the episode import: featured images and inline show-notes images.
//
// Source: the staged raw import's `media` table plus the files `stage.ts
// --media` copied to import/.work/media/<storage_key>. Only images that an
// imported episode uses are uploaded.
//
// Target: EmDash's media API. Files are matched on content hash (EmDash's own
// "sha1:<hex>" of the bytes), so a rerun finds every file already there and
// uploads nothing. The upload itself also asks EmDash to deduplicate.

import { DatabaseSync } from "node:sqlite";
import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import type { PTBlock } from "./wp-episode.ts";

export const MEDIA_FILE_PREFIX = "/_emdash/api/media/file/";

export type SourceMedia = {
	storageKey: string;
	filename: string;
	mimeType: string;
	width: number | null;
	height: number | null;
	alt: string | null;
	contentHash: string;
	path: string;
};

/** Why a source image reference could not be resolved to a staged file. */
export type Unresolved = { ref: string; reason: string };

export type Resolved = { media: SourceMedia; note?: string };

export const contentHash = (bytes: Uint8Array) => `sha1:${createHash("sha1").update(bytes).digest("hex")}`;

/** WordPress's resized copies: name-300x168.png is name.png scaled. */
const WP_SIZE_SUFFIX_RE = /-\d+x\d+(?=\.[a-z0-9]+$)/i;
const WP_UPLOADS_RE = /^https?:\/\/(?:www\.)?analyticshour\.io\/wp-content\/uploads\//i;

export class SourceLibrary {
	private byKey = new Map<string, SourceMedia>();
	private byFilename = new Map<string, SourceMedia[]>();

	constructor(dbPath: string, mediaDir: string) {
		const db = new DatabaseSync(dbPath, { readOnly: true });
		const rows = db.prepare("SELECT storage_key, filename, mime_type, width, height, alt, content_hash FROM media").all() as {
			storage_key: string;
			filename: string;
			mime_type: string;
			width: number | null;
			height: number | null;
			alt: string | null;
			content_hash: string | null;
		}[];
		db.close();
		for (const r of rows) {
			const m: SourceMedia = {
				storageKey: r.storage_key,
				filename: r.filename,
				mimeType: r.mime_type,
				width: r.width,
				height: r.height,
				alt: r.alt?.trim() || null,
				contentHash: r.content_hash ?? "",
				path: join(mediaDir, r.storage_key),
			};
			this.byKey.set(m.storageKey, m);
			this.byFilename.set(m.filename, [...(this.byFilename.get(m.filename) ?? []), m]);
		}
	}

	get size() {
		return this.byKey.size;
	}

	/**
	 * A source reference: the raw import's media URL, or (for the few inline
	 * images the WordPress importer didn't rewrite) the original WordPress
	 * uploads URL, matched on its filename.
	 */
	resolve(ref: string): Resolved | Unresolved {
		let m: SourceMedia | undefined;
		let note: string | undefined;
		if (ref.startsWith(MEDIA_FILE_PREFIX)) {
			m = this.byKey.get(ref.slice(MEDIA_FILE_PREFIX.length));
			if (!m) return { ref, reason: "not in the raw import's media table" };
		} else if (WP_UPLOADS_RE.test(ref)) {
			const name = decodeURIComponent(basename(new URL(ref).pathname));
			const exact = this.byFilename.get(name) ?? [];
			const full = name.replace(WP_SIZE_SUFFIX_RE, "");
			const original = full !== name ? (this.byFilename.get(full) ?? []) : [];
			const hits = exact.length ? exact : original;
			if (hits.length === 0) return { ref, reason: `WordPress file ${name} is not in the raw import's media` };
			if (hits.length > 1) return { ref, reason: `${hits.length} files in the raw import are named ${hits[0].filename}` };
			m = hits[0];
			note = exact.length ? `original WordPress URL matched by filename ${m.filename}` : `WordPress resized copy ${name}: the full-size original ${m.filename} is used`;
		} else {
			return { ref, reason: `external image (${new URL(ref).host}), not in the raw import` };
		}
		if (!existsSync(m.path)) return { ref, reason: `file ${m.storageKey} was not staged (run stage.ts with --media)` };
		return { media: m, ...(note ? { note } : {}) };
	}
}

export const isUnresolved = (r: Resolved | Unresolved): r is Unresolved => "reason" in r;

/** What the target's media API returns for an item (the fields used here). */
export type TargetMedia = {
	id: string;
	filename: string;
	mimeType: string;
	size?: number | null;
	storageKey: string;
	contentHash: string | null;
	width?: number | null;
	height?: number | null;
	alt?: string | null;
	blurhash?: string | null;
	dominantColor?: string | null;
};

export type UploadOutcome = { filename: string; hash: string; action: "uploaded" | "would upload" | "deduplicated by EmDash" };

/**
 * The target's media library, keyed by content hash. `ensure` returns the
 * target item for a source file, uploading it first when the target has no
 * file with the same bytes (or, in a dry run, a placeholder).
 */
export class TargetLibrary {
	private byHash = new Map<string, TargetMedia>();
	readonly uploads: UploadOutcome[] = [];
	/** Content hashes of every file an episode uses. */
	readonly used = new Set<string>();
	existingCount = 0;

	private client: any;
	private dryRun: boolean;

	constructor(client: any, dryRun: boolean) {
		this.client = client;
		this.dryRun = dryRun;
	}

	async load() {
		let cursor: string | undefined;
		do {
			const page = await this.client.mediaList({ limit: 100, ...(cursor ? { cursor } : {}) });
			for (const it of page.items as TargetMedia[]) if (it.contentHash && !this.byHash.has(it.contentHash)) this.byHash.set(it.contentHash, it);
			cursor = page.nextCursor ?? undefined;
		} while (cursor);
		this.existingCount = this.byHash.size;
	}

	/** With `fieldId`, the upload is checked against that field's allowedMimeTypes instead of EmDash's default list. */
	async ensure(src: SourceMedia, fieldId?: string): Promise<TargetMedia> {
		const bytes = readFileSync(src.path);
		const hash = contentHash(bytes);
		if (src.contentHash && src.contentHash !== hash) throw new Error(`${src.storageKey}: staged file hash ${hash} differs from the raw import's ${src.contentHash}`);
		this.used.add(hash);
		const have = this.byHash.get(hash);
		if (have) return have;
		if (this.dryRun) {
			const placeholder: TargetMedia = { id: `(new upload ${src.filename})`, filename: src.filename, mimeType: src.mimeType, storageKey: "", contentHash: hash, width: src.width, height: src.height };
			this.byHash.set(hash, placeholder);
			this.uploads.push({ filename: src.filename, hash, action: "would upload" });
			return placeholder;
		}
		const form = new FormData();
		form.append("file", new Blob([bytes], { type: src.mimeType }), src.filename);
		form.append("deduplicate", "true");
		if (fieldId) form.append("fieldId", fieldId);
		if (src.width && src.height) {
			form.append("width", String(src.width));
			form.append("height", String(src.height));
		}
		if (src.alt) form.append("alt", src.alt);
		const res = await this.client.transport.fetch(new Request(`${this.client.baseUrl}/_emdash/api/media`, { method: "POST", body: form }));
		await this.client.assertOk(res);
		const data = (await res.json()).data;
		const item = data.item as TargetMedia;
		if (item.contentHash && item.contentHash !== hash) throw new Error(`${src.filename}: EmDash stored hash ${item.contentHash}, expected ${hash}`);
		this.byHash.set(hash, item);
		this.uploads.push({ filename: src.filename, hash, action: data.deduplicated ? "deduplicated by EmDash" : "uploaded" });
		return item;
	}
}

/** The image field value, as the admin's media picker stores a local image. */
export function imageFieldValue(t: TargetMedia, alt: string | null) {
	return {
		provider: "local",
		id: t.id,
		...(alt ? { alt } : {}),
		...(t.width ? { width: t.width } : {}),
		...(t.height ? { height: t.height } : {}),
		mimeType: t.mimeType,
		filename: t.filename,
	};
}

/** A Portable Text image block pointing at the target's media item. */
export function imageBlock(source: PTBlock, t: TargetMedia): PTBlock {
	const { asset: _asset, ...rest } = source as PTBlock & { asset?: unknown };
	const out: PTBlock = {
		...rest,
		_type: "image",
		asset: { _ref: t.id, url: t.storageKey ? `${MEDIA_FILE_PREFIX}${t.storageKey}` : "" },
	};
	if (!out.alt) delete out.alt;
	if (t.width && t.height) Object.assign(out, { width: t.width, height: t.height });
	return out;
}

/** The reference an image block or featured-image value points at, for comparison. */
export function mediaIdentity(v: unknown): unknown {
	if (!v || typeof v !== "object") return v ?? null;
	if (Array.isArray(v)) return v.map(mediaIdentity);
	const o = v as Record<string, unknown>;
	if (o.provider === "local" && typeof o.id === "string") return { id: o.id, alt: o.alt ?? null };
	if (o._type === "image") {
		const a = (o.asset ?? {}) as Record<string, unknown>;
		const { asset: _a, width: _w, height: _h, ...rest } = o;
		return { ...rest, alt: o.alt ?? null, asset: a._ref ?? null };
	}
	return v;
}
