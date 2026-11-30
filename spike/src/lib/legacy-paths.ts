// slug -> old WordPress path ("/YYYY/MM/DD/slug/"), from the live sitemap.
// Regenerate with: node scripts/fetch-legacy-paths.mjs
import paths from "../data/legacy-paths.json";

const legacyPaths: Readonly<Record<string, string>> = paths;

export function legacyPathFor(slug: string): string | undefined {
	return Object.hasOwn(legacyPaths, slug) ? legacyPaths[slug] : undefined;
}

/** /YYYY/MM/DD/slug with or without the trailing slash. */
export const DATED_PATH_RE = /^\/(\d{4})\/(\d{2})\/(\d{2})\/([^/]+)\/?$/;
