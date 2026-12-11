// Raw HTML blocks in the WordPress import.
//
// EmDash's WordPress importer keeps a post as raw HTML (htmlBlock) when its
// content mixes the classic editor's page-builder markup with stray block
// comments such as "<!-- wp:shortcode -->" or "<!-- /wp:heading -->" (#161
// and the #110 rebroadcast in the Dec 11 export). Everywhere else the importer
// converted the same markup to Portable Text, with the page-builder shortcodes
// left as text, which is what lib/wp-episode.ts parses.
//
// This converts each htmlBlock with the importer's own converter
// (htmlToPortableText from @emdash-cms/gutenberg-to-portable-text, resolved
// from site/node_modules) after dropping the stray block comments, so these
// posts follow the same rules as every other episode. Keys are derived from
// the source block's key, so a rerun produces identical blocks.

import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { PTBlock } from "./wp-episode.ts";

const here = dirname(fileURLToPath(import.meta.url));
const siteRequire = createRequire(resolve(here, "..", "..", "site", "package.json"));
const { htmlToPortableText } = (await import(
	pathToFileURL(siteRequire.resolve("@emdash-cms/gutenberg-to-portable-text")).href
)) as { htmlToPortableText: (html: string, options?: { keyGenerator?: () => string }) => PTBlock[] };

const BLOCK_COMMENT_RE = /<!--\s*\/?wp:[^>]*?-->/g;

/** Replace every htmlBlock with the Portable Text EmDash's converter makes of it. */
export function expandHtmlBlocks(body: PTBlock[]): { body: PTBlock[]; converted: number } {
	let converted = 0;
	const out: PTBlock[] = [];
	body.forEach((b, i) => {
		if (b._type !== "htmlBlock") {
			out.push(b);
			return;
		}
		converted++;
		const base = String(b._key ?? `html${i}`);
		let n = 0;
		const keyGenerator = () => `${base}-c${n++}`;
		out.push(...htmlToPortableText(String(b.html ?? "").replace(BLOCK_COMMENT_RE, ""), { keyGenerator }));
	});
	return { body: out, converted };
}
