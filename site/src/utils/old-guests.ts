// The old WordPress guest pages, /guests/<slug>/ (196 of them), go to a search for
// the guest's name. No imports: the tests load this file without Astro.

/** Names that aren't just their slug with capitals. */
const NAMES: Record<string, string> = {
	"aurelie-pols": "Aurélie Pols",
	"capt-paul-lanzilotta": "Capt. Paul Lanzilotta",
	"chelsea-parlett-pelleriti": "Chelsea Parlett-Pelleriti",
	"dan-mccarthy": "Dan McCarthy",
	"david-mcbride": "David McBride",
	"dj-rich": "DJ Rich",
	"dr-brandeis-marshall": "Dr. Brandeis Marshall",
	"dr-janet-bastiman": "Dr. Janet Bastiman",
	"dr-lewis-carpenter": "Dr. Lewis Carpenter",
	"dr-nicholas-cifuentes-goodbody": "Dr. Nicholas Cifuentes-Goodbody",
	"dr-rebecca-goldin": "Dr. Rebecca Goldin",
	"dr-tiffany-perkins-munn": "Dr. Tiffany Perkins-Munn",
	"dumky-de-wilde": "Dumky de Wilde",
	"evan-lapointe": "Evan LaPointe",
	"g-elliott-morris": "G. Elliott Morris",
	"jack-ohagan": "Jack O'Hagan",
	"jason-derise": "Jason DeRise",
	"jd-long": "JD Long",
	"julie-hoyer-and-val-kroll": "Julie Hoyer and Val Kroll",
	"lizzie-allen-klein": "Lizzie Allen-Klein",
	"mai-alowaish": "Mai AlOwaish",
	"marten-schultzberg": "Mårten Schultzberg",
	"marybeth-maskovas": "MaryBeth Maskovas",
	"marybeth-moskovas": "MaryBeth Moskovas",
	"renee-cummings": "Renée Cummings",
	// Misspelled on WordPress; the episode says Stacey, and a search for Stacy finds nothing.
	"stacy-goers": "Stacey Goers",
};

/**
 * Where an old guest page goes, or null if the path names no guest. Only the first
 * part counts (WordPress had /guests/<slug>/page/2/ too). Other query parameters
 * are kept (campaign tags).
 */
export function guestSearch(path: string, params: URLSearchParams = new URLSearchParams()): string | null {
	const slug = path.split("/")[0].toLowerCase();
	if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return null;
	const name = Object.hasOwn(NAMES, slug) ? NAMES[slug] : slug.split("-").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
	const q = new URLSearchParams({ q: name });
	for (const [k, v] of params) if (k !== "q" && k !== "page") q.append(k, v);
	return `/search/?${q}`;
}
