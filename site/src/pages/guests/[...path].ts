// Old WordPress guest pages: to a search for the guest (#6).
import type { APIRoute } from "astro";
import { guestSearch } from "../../utils/old-guests";

export const GET: APIRoute = ({ params, url, redirect, rewrite }) => {
	const to = guestSearch(params.path ?? "", url.searchParams);
	return to ? redirect(to, 301) : rewrite("/404");
};
