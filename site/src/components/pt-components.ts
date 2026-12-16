// How page texts, show notes and transcripts render where it differs from EmDash.
import Embed from "./blocks/Embed.astro";
import Iframe from "./blocks/Iframe.astro";
import LinkMark from "./marks/Link.astro";

export const ptComponents = {
	// External links open in a new tab.
	mark: { link: LinkMark },
	// YouTube players set no cookies until played.
	type: { iframe: Iframe, embed: Embed },
};
