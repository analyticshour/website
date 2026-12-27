// The hosts are on the About page (Dec 27); this address was live from launch.
import type { APIRoute } from "astro";
import { hostsUrl } from "../../utils/hosts-url";

export const GET: APIRoute = ({ url, redirect }) => redirect(hostsUrl(url.search), 301);
