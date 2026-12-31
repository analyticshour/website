// The show's hosts, from the `hosts` collection (edited in the admin).
import { getEmDashCollection, type EmDashCollections } from "emdash";

export type HostData = EmDashCollections["hosts"];

/**
 * The hosts in sort_name order (then name): the active ones, for the About page and the
 * home page, and the former ones ("Active" unticked), for Host Emeritus on the About page (#93).
 */
export async function showHosts() {
	const { entries, error, cacheHint } = await getEmDashCollection("hosts");
	if (error) throw error;
	const all = entries.map((e) => e.data as HostData);
	const key = (h: HostData) => h.sort_name || h.name;
	all.sort((a, b) => key(a).localeCompare(key(b), "en") || a.name.localeCompare(b.name, "en"));
	return { hosts: all.filter((h) => h.active !== false), former: all.filter((h) => h.active === false), cacheHint };
}
