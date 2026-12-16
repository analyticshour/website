// WordPress's author pages: to the hosts (#6).
import type { APIRoute } from "astro";

export const GET: APIRoute = ({ url, redirect }) => redirect(`/hosts/${url.search}`, 301);
