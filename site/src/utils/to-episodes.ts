// WordPress's lists of episodes (/category/…, /episode_type/…, /has_guest/…) and its
// pages for single images that weren't part of an episode: all go to the archive (#6).
// Routes, not `redirects` in astro.config.mjs: the Cloudflare adapter turns a wildcard
// there into a rule that points at itself.
import type { APIRoute } from "astro";

export const GET: APIRoute = ({ url, redirect }) => redirect(`/episodes/${url.search}`, 301);
