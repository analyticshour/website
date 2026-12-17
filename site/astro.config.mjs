import cloudflare from "@astrojs/cloudflare";
import react from "@astrojs/react";
import { d1, r2 } from "@emdash-cms/cloudflare";
import { defineConfig, fontProviders } from "astro/config";
import emdash from "emdash/astro";

// The video behind the one post that isn't imported (drop_episodes in
// import/data/topics.json).
const YOUTUBE_URL = "https://www.youtube.com/watch?v=ZmJdv2JiBgo";

// The podcast feed. Podcast apps read Libsyn's already; WordPress served a copy at /feed/podcast/.
const PODCAST_FEED = "https://analyticshour.libsyn.com/rss";

export default defineConfig({
	output: "server",
	// Old WordPress pages and posts that moved or were dropped. Pages that keep their URL
	// need nothing here; whole groups of old addresses have routes in src/pages/ (guests/,
	// tag/, [year]/…/[...rest].ts, and those using utils/to-episodes.ts). No wildcards
	// here: the Cloudflare adapter makes them redirect to themselves.
	redirects: {
		"/welcome": { status: 301, destination: "/about/" },
		"/all-podcast-episodes": { status: 301, destination: "/episodes/" },
		"/themes": { status: 301, destination: "/episodes/" },
		"/homepage": { status: 301, destination: "/" },
		"/survey/aph-listener-survey-google-forms": { status: 301, destination: "/episodes/" },
		// The survey dataset's own page.
		"/survey/analytics-power-hour-2024-listener-survey-data-anonymized": { status: 301, destination: "/survey/" },
		"/feed": { status: 301, destination: PODCAST_FEED },
		"/feed/podcast": { status: 301, destination: PODCAST_FEED },
		"/feed/atom": { status: 301, destination: PODCAST_FEED },
		// WordPress's comments feed; comments were dropped.
		"/comments/feed": { status: 301, destination: "/" },
		"/sample-size-calculator-shiny-test": { status: 301, destination: "/" },
		"/digital-analytics-power-hour-x-superweek-livestream": { status: 301, destination: "/" },
		// The survey dataset's old file URL, to its stable route.
		"/wp-content/uploads/2025/01/Analytics-Power-Hour-2024-Listener-Survey-Data-anonymized-.xlsx": {
			status: 301,
			destination: "/survey/listener-survey-2024-data.xlsx",
		},
		"/2018/07/11/video-bonus-conversion-rates-meet-distributions-with-tim-wilson": { status: 301, destination: YOUTUBE_URL },
		"/2018/07/11/video-bonus-conversion-rates-meet-distributions-with-tim-wilson/conversionratedistribution": {
			status: 301,
			destination: "/episodes/",
		},
	},
	adapter: cloudflare(),
	image: {
		layout: "constrained",
		responsiveStyles: true,
	},
	integrations: [
		react(),
		emdash({
			database: d1({ binding: "DB", session: "auto", coalesce: true }),
			storage: r2({ binding: "MEDIA" }),
		}),
	],
	devToolbar: { enabled: false },
	// Downloaded at build time and served from the site (no Google Fonts requests).
	fonts: [
		{
			provider: fontProviders.google(),
			name: "Space Grotesk",
			cssVariable: "--font-heading",
			weights: [500, 600, 700],
			styles: ["normal"],
			subsets: ["latin"],
			fallbacks: ["system-ui", "sans-serif"],
		},
		{
			provider: fontProviders.google(),
			name: "Inter",
			cssVariable: "--font-body",
			weights: [400, 500, 600],
			styles: ["normal", "italic"],
			subsets: ["latin"],
			fallbacks: ["system-ui", "sans-serif"],
		},
	],
});
