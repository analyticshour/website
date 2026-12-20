// Old WordPress guest pages: to the guest's episodes on /episodes/ (#6, #50).
import type { APIRoute } from "astro";
import { guestFilter } from "../../utils/old-guests";

export const GET: APIRoute = ({ params, url, redirect, rewrite }) => {
	const to = guestFilter(params.path ?? "", url.searchParams);
	return to ? redirect(to, 301) : rewrite("/404");
};
