// Files uploaded to WordPress, /wp-content/uploads/…: to the same file in the media
// library (#6). One that wasn't brought over is a 404. (Not in a folder named
// "uploads": git ignores those.)
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import files from "../../data/old-uploads.json";
import { uploadHash } from "../../utils/old-uploads";

export const GET: APIRoute = async ({ params, locals, redirect, rewrite }) => {
	const [, path] = /^uploads\/(.+)$/.exec(params.path ?? "") ?? [];
	const hash = path ? uploadHash(files, path) : null;
	if (!hash) return rewrite("/404");
	const db = (env as unknown as { DB: D1Database }).DB;
	const key = await db.prepare("SELECT storage_key FROM media WHERE content_hash = ? AND status = 'ready'").bind(hash).first<string>("storage_key");
	if (!key) return rewrite("/404");
	return redirect(locals.emdash?.getPublicMediaUrl?.(key) ?? `/_emdash/api/media/file/${encodeURIComponent(key)}`, 301);
};
