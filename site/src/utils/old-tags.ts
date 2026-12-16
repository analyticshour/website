// The old WordPress tag pages, /tag/<slug>/, go to the topic the tag became
// (import/data/topics.json, by_tag), or to every episode where it became none.
// No imports: the tests load this file without Astro.

/** Tag slug → topic slug. A tag that became two topics goes to the first. */
export const TAG_TOPICS: Record<string, string> = {
	ai: "ai",
	"career-development": "careers-and-mentorship",
	"data-engineering": "data-and-analytics-engineering",
	"data-science-statistics": "statistics-and-data-science",
	"digital-marketing-media": "marketing-measurement",
	governance: "privacy-governance-and-ethics",
	implementation: "tracking-and-implementation",
	"industry-trends": "industry-trends",
	"managing-teams": "leading-analytics-teams",
	privacy: "privacy-governance-and-ethics",
	"programming-code": "data-and-analytics-engineering",
	reporting: "storytelling-and-visualization",
	"testing-optimization": "experimentation-and-testing",
	"working-with-stakeholders": "stakeholders-and-business-value",
};

/** Where an old tag page goes. Only the first part of the path counts (/tag/ai/page/2/); campaign tags are kept. */
export function tagEpisodes(path: string, params: URLSearchParams = new URLSearchParams()): string {
	const slug = path.split("/")[0].toLowerCase();
	const q = new URLSearchParams(Object.hasOwn(TAG_TOPICS, slug) ? { topic: TAG_TOPICS[slug] } : {});
	for (const [k, v] of params) if (!["topic", "cursor", "prev"].includes(k)) q.append(k, v);
	return q.size ? `/episodes/?${q}` : "/episodes/";
}
