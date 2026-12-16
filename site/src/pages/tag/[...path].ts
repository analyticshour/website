// Old WordPress tag pages: to the tag's topic (#6).
import type { APIRoute } from "astro";
import { tagEpisodes } from "../../utils/old-tags";

export const GET: APIRoute = ({ params, url, redirect }) => redirect(tagEpisodes(params.path ?? "", url.searchParams), 301);
