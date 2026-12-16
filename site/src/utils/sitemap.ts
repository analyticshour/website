// The episodes for /sitemap-episodes.xml. Its own file, without Astro, so that
// test/public-yet.test.ts can run the query.
import { publicYetSql } from "./public-yet.ts";
import type { Query } from "./search.ts";

export type SitemapEpisode = { id: string; title: string; slug: string | null; legacy_path: string | null; published_at: string; lastmod: string };

/** Public episodes not marked "noindex" in their SEO settings, oldest first. lastmod is the last edit, or the publish date if later. */
export const sitemapEpisodes = (query: Query) =>
	query<SitemapEpisode>(
		`SELECT e.id, e.title, e.slug, e.legacy_path, e.published_at,
			strftime('%Y-%m-%dT%H:%M:%SZ', max(julianday(e.updated_at), julianday(e.published_at), coalesce(julianday(s.updated_at), 0))) AS lastmod
		FROM ec_episodes e LEFT JOIN _emdash_seo s ON s.collection = 'episodes' AND s.content_id = e.id
		WHERE ${publicYetSql("e")} AND coalesce(s.seo_no_index, 0) = 0
		ORDER BY e.published_at, e.id`,
	);
