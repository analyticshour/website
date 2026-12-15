// Portable Text without its random keys. EmDash's WordPress importer gives
// every block, span and link a new random `_key` on each import, so two imports
// of the same post differ in nothing else. Pure: no I/O.

/**
 * A copy with every `_key` left out. A span names its link by that link's key
 * (in `marks`), so there the key becomes the link's place in its block's
 * `markDefs`: a link moved to other words, or pointed elsewhere, still shows.
 * `leaf` may replace any other property's value (return undefined to keep it).
 */
export function withoutKeys(v: unknown, leaf: (key: string, value: unknown) => unknown = () => undefined, names: Map<unknown, string> = new Map()): unknown {
	if (Array.isArray(v)) return v.map((x) => withoutKeys(x, leaf, names));
	if (!v || typeof v !== "object") return v;
	const o = v as Record<string, unknown>;
	const own = Array.isArray(o.markDefs) ? new Map<unknown, string>(o.markDefs.map((d, i) => [(d as { _key?: string } | null)?._key, `link ${i}`])) : names;
	const out: Record<string, unknown> = {};
	for (const [k, x] of Object.entries(o)) {
		if (k === "_key") continue;
		if (k === "marks" && Array.isArray(x)) out[k] = x.map((m) => own.get(m) ?? m);
		else out[k] = leaf(k, x) ?? withoutKeys(x, leaf, own);
	}
	return out;
}
