// Easter egg (#97): the "Rock Flag and Eagle" clip from It's Always Sunny in
// Philadelphia, the one in the FAQ, while rocks, American flags and eagles fall.
// "What's Rock flag?" "Go to our site and type rockflag."
import { youtubePlayer } from "./youtube";

/** The FAQ's video. */
const CLIP = "https://www.youtube.com/watch?v=nQd7g565e2I";

// Drawn, not the flag emoji: Windows shows that one as the letters "US".
const STRIPES = Array.from({ length: 7 }, (_, i) => `<path d="M0 ${i * 4 + 1}h50" stroke="#b22234" stroke-width="2"/>`).join("");
const STARS = Array.from({ length: 20 }, (_, i) => `<circle cx="${2.5 + (i % 5) * 3.8}" cy="${2 + Math.floor(i / 5) * 3.3}" r=".8"/>`).join("");
const FLAG = `<svg viewBox="0 0 50 26" width="58" height="30" style="display:block"><path fill="#fff" d="M0 0h50v26H0z"/>${STRIPES}<path fill="#3c3b6e" d="M0 0h20v14H0z"/><g fill="#fff">${STARS}</g></svg>`;
const FALLING = ["🪨", FLAG, "🦅"];

/** Opens the clip over the page and plays it. */
export function rockFlag() {
	const player = youtubePlayer(CLIP);
	if (!player || document.querySelector("dialog[open]")) return;

	// A modal dialog: the page behind can't be reached meanwhile. Escape closes it, except
	// once the focus is in YouTube's player, which keeps the key; the button always does.
	const dialog = document.createElement("dialog");
	dialog.setAttribute("aria-label", "Rock Flag and Eagle");
	dialog.style.cssText =
		"position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;overflow:hidden;background:#1a1040d9";

	// As wide as fits with the whole 16:9 player and the button on screen.
	const box = document.createElement("div");
	box.style.cssText =
		"position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1;width:min(900px,calc(100vw - 32px),calc((100vh - 120px) * 16 / 9))";
	const close = document.createElement("button");
	close.type = "button";
	close.textContent = "Close";
	close.style.cssText =
		"display:block;margin:0 0 10px auto;min-height:44px;padding:0 20px;border:0;border-radius:999px;background:var(--aqua);color:var(--navy);font:600 15px var(--body);cursor:pointer";
	const video = document.createElement("iframe");
	video.src = `${player}?autoplay=1&rel=0`;
	video.title = "Rock Flag and Eagle (YouTube video)";
	video.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture";
	video.allowFullscreen = true;
	video.style.cssText = "display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:14px;background:#000";
	box.appendChild(close);
	box.appendChild(video);
	dialog.appendChild(box);

	close.addEventListener("click", () => dialog.close());
	dialog.addEventListener("click", (e) => {
		if (e.target === dialog) dialog.close(); // beside the player
	});
	dialog.addEventListener("close", () => dialog.remove()); // stops the video too

	document.body.appendChild(dialog);
	dialog.showModal();
	if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) rain(dialog);
}

/** Rocks, flags and eagles, once, behind the player. */
function rain(into: HTMLElement) {
	for (let i = 0; i < 42; i++) {
		const item = document.createElement("div");
		item.setAttribute("aria-hidden", "true");
		item.innerHTML = FALLING[i % FALLING.length]!;
		item.style.cssText = `position:absolute;top:-80px;left:${Math.random() * 96}%;font-size:44px;line-height:1;pointer-events:none`;
		into.appendChild(item);
		item.animate([{ transform: "none" }, { transform: `translateY(calc(100vh + 160px)) rotate(${Math.random() * 720 - 360}deg)` }], {
			duration: 2500 + Math.random() * 3000,
			delay: Math.random() * 3000,
			easing: "linear",
			fill: "both",
		}).onfinish = () => item.remove();
	}
}
