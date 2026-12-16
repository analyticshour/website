// Image sizes: the attributes that let a browser pick a file close to the size
// an image is shown at (#39), and the picture a shared link shows (#83).
import { getImage } from "astro:assets";

type ImageValue = { id?: string; src?: string; width?: number; height?: number; meta?: Record<string, unknown> };

const WIDTHS = [160, 240, 320, 480, 640, 800, 960, 1280, 1600, 1920];

/**
 * Attributes for EmDash's <Image>. `shown` is the widest the image gets on the
 * page, in CSS pixels; files go up to twice that (sharp screens), never past the
 * original. `sizes` is how wide it is at each screen width. Without these the
 * browser is offered 640px and up, and told the image fills the screen.
 */
export function imageSizes(image: unknown, shown: number, sizes: string) {
	const { width, height } = (image ?? {}) as ImageValue;
	if (!width || !height) return { sizes };
	const max = Math.min(shown * 2, width);
	const widths = [...WIDTHS.filter((w) => w < max), max];
	return { width: max, height: Math.round((max * height) / width), widths, sizes };
}

/** Social sites show a link's picture at this shape. */
const SHARE = { width: 1200, height: 630 };

/**
 * The address of an image cropped for sharing, or null when there is none. Goes
 * through the resizer: the originals run to several MB, and robots.txt keeps
 * crawlers out of /_emdash/, where they are.
 */
export async function shareImageUrl(image: unknown, origin: string): Promise<string | null> {
	const { src, width, height, meta } = (image ?? {}) as ImageValue;
	const key = meta?.storageKey;
	if (!width || !height || (!src && typeof key !== "string")) return null;
	const file = src || `/_emdash/api/media/file/${encodeURIComponent(key as string)}`;
	// As large as the original allows: never blown up.
	const w = Math.round(Math.min(SHARE.width, width, (height * SHARE.width) / SHARE.height));
	const h = Math.round((w * SHARE.height) / SHARE.width);
	try {
		const result = await getImage({ src: new URL(file, origin).href, width: w, height: h, fit: "cover", format: "jpeg", layout: "none" });
		return new URL(result.src, origin).href;
	} catch (e) {
		console.error(`[share-image] ${(e as Error).message}`);
		return null;
	}
}
