// Addresses below an episode's: WordPress gave each image in a post a page of its
// own there (/2016/12/20/<slug>/images/, /<slug>/attachment/210/). They go to the
// episode (#6), only if it is public: a 301 is kept by browsers, so never one
// to an episode an editor is previewing.
import type { APIRoute } from "astro";
import { episodeUrl, findEpisodeByPath, type EpisodeData } from "../../../../../utils/episodes";
import { isPublicYet } from "../../../../../utils/public-yet";

export const GET: APIRoute = async ({ url, redirect, rewrite }) => {
	const { entry } = await findEpisodeByPath(`${url.pathname.split("/").slice(0, 5).join("/")}/`);
	const data = entry?.data as unknown as EpisodeData | undefined;
	const to = data && isPublicYet(data) && episodeUrl(data);
	return to ? redirect(`${to}${url.search}`, 301) : rewrite("/404");
};
