// The episodes' part of the sitemap, in place of EmDash's: EmDash lists every
// published episode, also one dated in the future (docs/decisions/0004-public-yet.md).
// EmDash still serves /sitemap.xml, which points here, and /sitemap-pages.xml.
import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { getSiteSettings } from "emdash";
import { getPublicOrigin } from "emdash/api/route-utils";
import { episodeUrl } from "../utils/episodes";
import type { Query } from "../utils/search";
import { sitemapEpisodes } from "../utils/sitemap";

export const prerender = false;

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export const GET: APIRoute = async ({ locals, url }) => {
	const db = (env as unknown as { DB: D1Database }).DB;
	const query: Query = async <T,>(sql: string, params: (string | number)[] = []) => (await db.prepare(sql).bind(...params).all<T>()).results;
	const [episodes, settings] = await Promise.all([sitemapEpisodes(query), getSiteSettings()]);
	// The same address EmDash puts in /sitemap.xml.
	const site = (settings.url || getPublicOrigin(url, locals.emdash?.config)).replace(/\/$/, "");
	const urls = episodes.flatMap((e) => {
		const path = episodeUrl({ ...e, publishedAt: new Date(e.published_at) });
		return path ? [`  <url>\n    <loc>${xml(site + path)}</loc>\n    <lastmod>${e.lastmod}</lastmod>\n  </url>`] : [];
	});
	return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, {
		headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
	});
};
