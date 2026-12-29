// Listener reviews, from the `reviews` collection (edited in the admin:
// docs/production.md, "Listener reviews").
import { getEmDashCollection } from "emdash";
import type { EpisodeData } from "./episodes";
import { reviewsInTurn, type Review } from "./review-rules";
import { episodeTurn } from "./sponsor-rules";

/**
 * The home page's three reviews. They change when an episode comes out, as the
 * sponsors do. A failure here (such as the collection not being there yet) is
 * logged and shows no reviews: the home page doesn't depend on them.
 */
export async function homeReviews(latest: EpisodeData | undefined): Promise<{ reviews: Review[]; tags: string[] }> {
	try {
		const { entries, error, cacheHint } = await getEmDashCollection("reviews");
		if (error) throw error;
		const all = entries.map((e) => e.data as Review);
		return { reviews: reviewsInTurn(all, episodeTurn(latest?.episode_number)), tags: [...(cacheHint?.tags ?? [])] };
	} catch (err) {
		console.error("Listener reviews not shown:", err);
		// Still tagged, so publishing a review refreshes a page cached without them.
		return { reviews: [], tags: ["reviews"] };
	}
}
