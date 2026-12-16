// Closes EmDash's own search addresses to visitors. EmDash leaves them open to
// everyone, and they go by status only, so they would show a published episode
// before its date, transcript included (docs/decisions/0004-public-yet.md).
// Visitors search at /search/.
//
// The admin uses the first one. This runs after EmDash's middleware, which sets
// locals.user there for a signed-in editor. On the second it never does, so that
// one is closed to everyone; only EmDash's LiveSearch component, which we don't
// use, needs it.
import type { MiddlewareHandler } from "astro";

export const NOT_FOR_VISITORS = ["/_emdash/api/search", "/_emdash/api/search/suggest"];

export const onRequest: MiddlewareHandler = (context, next) =>
	NOT_FOR_VISITORS.includes(context.routePattern) && !context.locals.user ? new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } }) : next();
