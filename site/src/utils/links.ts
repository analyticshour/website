// Which links open in a new tab: http(s) links to another site. Links within
// this site, including old analyticshour.io URLs (they become this site at
// cutover), relative links, #anchors, mailto: and tel: stay in the same tab.
const OWN_HOSTS = new Set(["analyticshour.io", "www.analyticshour.io"]);

export function isExternal(href: string | null | undefined, here: URL): boolean {
	if (!href) return false;
	let u: URL;
	try {
		u = new URL(href, here);
	} catch {
		return false;
	}
	if (u.protocol !== "http:" && u.protocol !== "https:") return false;
	return u.host !== here.host && !OWN_HOSTS.has(u.hostname);
}

/** The APH Librarian (an app for Claude and ChatGPT): its own site has the install links. */
export const LIBRARIAN = "https://mcp.analyticshour.io/";

/** Request a sticker: the site's own form (#75). */
export const STICKER_FORM = "/request-a-sticker/";

/**
 * The Google Form stickers were requested through before (#75). Links to it in
 * pages and show notes (the FAQ's, for one) go to the site's form instead, so
 * no one fills in the old one. The text stays as written in the admin.
 */
const OLD_STICKER_FORM = /^https?:\/\/docs\.google\.com\/forms\/d\/e\/1FAIpQLSfL5KVqtT_qhTeePqIgDhaDSf-8ovzf6a2v6usblF8xgAnmpw(\/|$|\?)/;

/** A stored link's href, with old addresses that moved replaced by the new one. */
export function currentHref(href: string): string {
	return OLD_STICKER_FORM.test(href) ? STICKER_FORM : href;
}

/** Spread onto an <a>: target and rel for external links, nothing otherwise. */
export function linkAttrs(href: string | null | undefined, here: URL) {
	return isExternal(href, here) ? { target: "_blank", rel: "noopener" } : {};
}
