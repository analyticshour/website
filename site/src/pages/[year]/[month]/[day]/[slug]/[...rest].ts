// Addresses below an episode's: WordPress gave each image in a post a page of its
// own there (/2016/12/20/<slug>/images/, /<slug>/attachment/210/). They go to the
// episode (#6).
import type { APIRoute } from "astro";
import { episodeUrl, findEpisodeByPath, type EpisodeData } from "../../../../../utils/episodes";

export const GET: APIRoute = async ({ url, redirect, rewrite }) => {
	const { entry } = await findEpisodeByPath(`${url.pathname.split("/").slice(0, 5).join("/")}/`);
	const to = entry && episodeUrl(entry.data as unknown as EpisodeData);
	return to ? redirect(`${to}${url.search}`, 301) : rewrite("/404");
};
