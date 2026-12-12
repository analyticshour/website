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

/** Spread onto an <a>: target and rel for external links, nothing otherwise. */
export function linkAttrs(href: string | null | undefined, here: URL) {
	return isExternal(href, here) ? { target: "_blank", rel: "noopener" } : {};
}
