import { defineMiddleware } from "astro:middleware";
import { DATED_PATH_RE, legacyPathFor } from "./lib/legacy-paths";

// Astro's trailingSlash stays "ignore" (EmDash's own routes break with
// "always"), so episode URLs get their trailing slash here instead.
// EmDash registers its middleware with order "pre", so it runs before this.
export const onRequest = defineMiddleware((context, next) => {
	const { pathname, search } = context.url;

	if (pathname.startsWith("/_emdash") || pathname.startsWith("/.well-known")) return next();
	if (pathname.endsWith("/")) return next();

	const m = pathname.match(DATED_PATH_RE);
	if (!m) return next();

	// Known episode: go straight to its old path, which also fixes a wrong
	// date in the same hop. Unknown slug: fall through to the route's 404.
	const target = legacyPathFor(decodeURIComponent(m[4]));
	if (!target) return next();
	return context.redirect(target + search, 301);
});
