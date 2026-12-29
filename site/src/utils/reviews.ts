// Listener reviews, from the `reviews` collection (edited in the admin:
// docs/production.md, "Listener reviews").
import { getEmDashCollection } from "emdash";
import type { EpisodeData } from "./episodes";
import { reviewsInTurn, type Review } from "./review-rules";
import { episodeTurn } from "./sponsor-rules";

/**
 * The home page's three reviews. They change when an episode comes out, as the
 * sponsors do. The home page doesn't depend on them: a collection that isn't
 * there yet reads as empty, and any other failure is logged and shows none.
 * Always tagged, so publishing a review refreshes a page cached without them.
 */
export async function homeReviews(latest: EpisodeData | undefined): Promise<{ reviews: Review[]; tags: string[] }> {
	try {
		const { entries, error, cacheHint } = await getEmDashCollection("reviews");
		if (error) throw error;
		const all = entries.map((e) => e.data as Review);
		return { reviews: reviewsInTurn(all, episodeTurn(latest?.episode_number)), tags: [...new Set(["reviews", ...(cacheHint?.tags ?? [])])] };
	} catch (err) {
		console.error("Listener reviews not shown:", err);
		return { reviews: [], tags: ["reviews"] };
	}
}
