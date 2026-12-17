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

/** Request a sticker: a Google Form until the form on the site is built (#75). The FAQ links to it too. */
export const STICKER_FORM = "https://docs.google.com/forms/d/e/1FAIpQLSfL5KVqtT_qhTeePqIgDhaDSf-8ovzf6a2v6usblF8xgAnmpw/viewform";

/** Spread onto an <a>: target and rel for external links, nothing otherwise. */
export function linkAttrs(href: string | null | undefined, here: URL) {
	return isExternal(href, here) ? { target: "_blank", rel: "noopener" } : {};
}
