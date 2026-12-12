// Topics replace the WordPress tags (decision of Dec 12). The agreed mapping
// is data/topics.json: an episode's topics are its WordPress tags mapped
// through by_tag, plus by_episode (keyed by legacy path). Categories are
// ignored. Posts in drop_episodes are not imported.

import { readFileSync } from "node:fs";

type TopicsFile = {
	topics: { slug: string; name: string; description: string }[];
	by_tag: Record<string, string[]>;
	by_episode: Record<string, string[]>;
	drop_episodes: Record<string, string>;
};

const file: TopicsFile = JSON.parse(readFileSync(new URL("../data/topics.json", import.meta.url), "utf8"));

/** Every topic, in the agreed order. */
export const TOPICS = file.topics;
const slugByName = new Map(TOPICS.map((t) => [t.name, t.slug]));
// A name that isn't a topic is a mistake in the file: stop before anything is mapped.
for (const [key, names] of [...Object.entries(file.by_tag), ...Object.entries(file.by_episode)])
	for (const name of names) if (!slugByName.has(name)) throw new Error(`data/topics.json: "${key}" maps to "${name}", which is not one of the topics`);

/** Why a post is left out of the import, or null. */
export const dropReason = (legacyPath: string | undefined): string | null =>
	legacyPath && Object.hasOwn(file.drop_episodes, legacyPath) ? `in drop_episodes (data/topics.json): ${file.drop_episodes[legacyPath]}` : null;

/**
 * The episode's topic slugs, in the agreed order. A tag by_tag doesn't list
 * (added in WordPress since the mapping was agreed) is returned, not dropped
 * silently; one mapped to [] is a decision and adds nothing.
 */
export function episodeTopics(tags: string[], legacyPath: string | undefined): { topics: string[]; unmappedTags: string[] } {
	const names = new Set<string>();
	const unmappedTags: string[] = [];
	for (const tag of tags) {
		if (Object.hasOwn(file.by_tag, tag)) for (const n of file.by_tag[tag]) names.add(n);
		else unmappedTags.push(tag);
	}
	if (legacyPath && Object.hasOwn(file.by_episode, legacyPath)) for (const n of file.by_episode[legacyPath]) names.add(n);
	return { topics: TOPICS.filter((t) => names.has(t.name)).map((t) => t.slug), unmappedTags };
}

/** by_episode paths that none of `paths` is: they'd assign nothing. */
export const unusedEpisodePaths = (paths: Set<string>): string[] => Object.keys(file.by_episode).filter((p) => !paths.has(p));
