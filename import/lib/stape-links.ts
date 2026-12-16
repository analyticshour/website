// Stape's tracker (a Sheet exported as CSV): which link each episode uses.
import { parseCsv } from "./reviewed-links.ts";

/**
 * Episode number → link, for the rows that have a link. Later episodes are in
 * the tracker before their link is. Anything unexpected is an error, all listed
 * at once, so the import stops before writing.
 */
export function readStapeLinks(csv: string): { links: Map<number, string>; errors: string[] } {
	const links = new Map<number, string>();
	const errors: string[] = [];
	for (const row of parseCsv(csv, ["Episode #", "Stape Link"])) {
		const [number, link] = [row["Episode #"], row["Stape Link"]];
		if (!link) continue;
		if (!/^\d+$/.test(number)) errors.push(`"${number}" isn't an episode number (link ${link})`);
		else if (!/^https:\/\/[^\s/]+\/\S*$/.test(link)) errors.push(`#${number}: "${link}" isn't an https address`);
		else if (links.has(Number(number))) errors.push(`#${number} is in the tracker twice`);
		else links.set(Number(number), link);
	}
	return { links, errors };
}
