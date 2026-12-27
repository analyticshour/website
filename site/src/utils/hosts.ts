// The show's hosts, from the `hosts` collection (edited in the admin).
import { getEmDashCollection, type EmDashCollections } from "emdash";

export type HostData = EmDashCollections["hosts"];

/** Active hosts in sort_name order (then name): the About page and the home page. */
export async function activeHosts() {
	const { entries, error, cacheHint } = await getEmDashCollection("hosts");
	if (error) throw error;
	const hosts = entries.map((e) => e.data as HostData).filter((h) => h.active !== false);
	const key = (h: HostData) => h.sort_name || h.name;
	hosts.sort((a, b) => key(a).localeCompare(key(b), "en") || a.name.localeCompare(b.name, "en"));
	return { hosts, cacheHint };
}
