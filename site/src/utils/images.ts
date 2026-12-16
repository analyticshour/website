// Image sizes: the attributes that let a browser pick a file close to the size
// an image is shown at (#39), and the picture a shared link shows (#83).
import { getImage } from "astro:assets";

type ImageValue = { id?: string; src?: string; width?: number; height?: number; meta?: Record<string, unknown> };

/**
 * The files on offer. Cloudflare counts each image at each size once a month, 5,000
 * of them free, so every place an image is shown shares this one short list.
 */
const WIDTHS = [160, 320, 480, 640, 960, 1280, 1600];

/**
 * Attributes for EmDash's <Image>. `sizes` is how wide the image is at each screen
 * width; `max` is the largest file worth offering (twice the widest it is shown, for
 * sharp screens). Never past the original. Without these the browser is offered 640px
 * and up, and told the image fills the screen.
 */
export function imageSizes(image: unknown, sizes: string, max = 1600) {
	const { width, height } = (image ?? {}) as ImageValue;
	if (!width || !height) return { sizes };
	const largest = Math.min(max, width);
	const widths = [...WIDTHS.filter((w) => w < largest), largest];
	return { width: largest, height: Math.round((largest * height) / width), widths, sizes };
}

/** Social sites show a link's picture at this shape. */
const SHARE = { width: 1200, height: 630 };

/**
 * The address of an image cropped for sharing, or null when there is none. Goes
 * through the resizer: the originals run to several MB, and robots.txt keeps
 * crawlers out of /_emdash/, where they are. An image on another site is used as it is.
 */
export async function shareImageUrl(image: unknown, origin: string): Promise<string | null> {
	const { src, width, height, meta } = (image ?? {}) as ImageValue;
	if (src && URL.canParse(src) && new URL(src).origin !== origin) return /^https?:/.test(src) ? src : null;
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
