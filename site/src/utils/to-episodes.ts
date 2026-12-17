// WordPress's lists of episodes (/category/…, /episode_type/…, /has_guest/…) and its
// pages for single images that weren't part of an episode: all go to the archive (#6).
// Routes, not `redirects` in astro.config.mjs: the Cloudflare adapter turns a wildcard
// there into a rule that points at itself.
import type { APIRoute } from "astro";

export const GET: APIRoute = ({ url, redirect }) => redirect(`/episodes/${url.search}`, 301);

/** WordPress's date archives: /2016/, /2016/12/, /2016/12/20/, and the later pages of a year or month (/2016/page/2/). */
export const isDateArchive = (pathname: string) =>
	/^\/(19|20)\d\d(\/(0[1-9]|1[0-2]))?(\/page\/\d+)?\/?$/.test(pathname) ||
	/^\/(19|20)\d\d\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\/?$/.test(pathname);

/** For the routes two and three folders deep, which any address can reach. */
export const GET_DATE_ARCHIVE: APIRoute = (context) => (isDateArchive(context.url.pathname) ? GET(context) : context.rewrite("/404"));
