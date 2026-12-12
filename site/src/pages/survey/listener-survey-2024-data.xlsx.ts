// Stable URL for the 2024 listener survey dataset: redirects to the file in the
// survey page's `attachment` field. Media URLs contain an ID that differs per
// environment and changes when the file is replaced, so link here instead.
// 302, not 301: the target can change.
import type { APIRoute } from "astro";
import { getEmDashEntry } from "emdash";

export const prerender = false;

export const GET: APIRoute = async ({ locals, redirect }) => {
	const { entry, error } = await getEmDashEntry("pages", "survey");
	if (error) throw error;
	const key = entry?.data.attachment?.meta?.storageKey;
	if (typeof key !== "string" || !key) return new Response("Not found", { status: 404 });
	return redirect(locals.emdash?.getPublicMediaUrl?.(key) ?? `/_emdash/api/media/file/${encodeURIComponent(key)}`, 302);
};
