// WordPress's author pages: to the hosts (#6).
import type { APIRoute } from "astro";
import { hostsUrl } from "../../utils/hosts-url";

export const GET: APIRoute = ({ url, redirect }) => redirect(hostsUrl(url.search), 301);
