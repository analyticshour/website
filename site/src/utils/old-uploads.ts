// WordPress's addresses for uploaded files, /wp-content/uploads/<year>/<month>/<file>
// (src/data/old-uploads.json, made by import/old-uploads.ts).
// No imports: the tests load this file without Astro.

/** The content hash of the file an old address is for, or null if it wasn't brought over. `path` is what follows /wp-content/uploads/. */
export function uploadHash(files: Record<string, string>, path: string): string | null {
	const file = path.replace(/\/$/, "");
	// WordPress's smaller copies (name-300x200.jpg) go to the full-size file.
	const found = [file, file.replace(/-\d+x\d+(?=\.\w+$)/, "")].find((p) => Object.hasOwn(files, p));
	return found ? files[found] : null;
}
