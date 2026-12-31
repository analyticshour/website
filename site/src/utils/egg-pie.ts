// Easter egg (#97): the worst pie chart we could think of. 3D, exploding, spinning,
// and its slices add up to 260.111%. After five seconds it becomes a donut (episode 116).
// The paperclip's "chart crime" is from episode 276.

// Label, "percent", the slice's actual size (unrelated, on purpose), colour.
const SLICES: [string, string, number, string][] = [
	["It depends", "41.37%", 26, "#ff2e7e"],
	["Other", "38.2%", 20, "#05f2db"],
	["Other (other)", "17.04%", 14, "#ffd400"],
	["(not set)", "29.001%", 17, "#7a5cff"],
	["Vibes", "22%", 12, "#ff7a00"],
	["N/A", "12.5%", 8, "#2ecc40"],
	["Last click", "100%", 3, "#ff0000"],
];
const TOTAL = SLICES.reduce((sum, [, , size]) => sum + size, 0);
const NOTES = ["Total: 260.111%", "n = 7", "Axis does not start at zero"];
const COMIC = '"Comic Sans MS", "Comic Sans", "Chalkboard SE", "Comic Neue", cursive';
const DONUT_AFTER = 5; // seconds

const PAPERCLIP = `<svg viewBox="0 0 62 110" width="62" height="110" aria-hidden="true" fill="none" stroke="#8b95a8" stroke-width="6" stroke-linecap="round" style="flex:none"><path d="M44 34V80a14 14 0 0 1-28 0V24a10 10 0 0 1 20 0V74a5 5 0 0 1-10 0V40"/><g stroke="#000" stroke-width="2" fill="#fff"><circle cx="19" cy="36" r="9"/><circle cx="43" cy="36" r="9"/></g><g fill="#000" stroke="none"><circle cx="17" cy="38" r="3.5"/><circle cx="41" cy="38" r="3.5"/></g><path d="M10 22l14-3M38 19l14 5" stroke="#000" stroke-width="3"/></svg>`;

/** The colour, darker: the sides of a slice. */
const side = (hex: string) => `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.55)).join()})`;

/** Puts the chart over the page. Returns what takes it away. */
export function showPie(): () => void {
	const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const overlay = document.createElement("div");
	overlay.style.cssText = "position:fixed;inset:0;z-index:1000;background:#1a1040e8";
	const canvas = document.createElement("canvas");
	canvas.style.cssText = "display:block;width:100%;height:100%";
	canvas.setAttribute("role", "img");
	canvas.setAttribute("aria-label", "A terrible 3D exploding pie chart. Its slices add up to 260.111%.");
	const helper = document.createElement("div");
	helper.style.cssText = "position:absolute;right:18px;bottom:14px;display:flex;align-items:flex-end;gap:10px;max-width:min(380px,calc(100% - 36px))";
	helper.innerHTML = PAPERCLIP;
	const bubble = document.createElement("div");
	bubble.style.cssText = `background:#ffc;color:#000;border:1px solid #000;border-radius:10px;padding:12px 14px;font:15px/1.4 ${COMIC}`;
	helper.insertBefore(bubble, helper.firstChild);
	overlay.appendChild(canvas);
	overlay.appendChild(helper);
	document.body.appendChild(overlay);

	const ctx = canvas.getContext("2d");
	const start = performance.now();
	let frame = 0;

	const draw = (now: number) => {
		const t = Math.max(0, now - start) / 1000;
		const donut = t > DONUT_AFTER;
		const says = donut
			? "I know pie charts are old. We'll make it the donut."
			: "It looks like you're trying to commit a chart crime. Want some help with that?";
		if (bubble.textContent !== says) bubble.textContent = says;
		frame = requestAnimationFrame(draw);
		if (!ctx) return;

		const W = window.innerWidth;
		const H = window.innerHeight;
		const dpr = window.devicePixelRatio || 1;
		canvas.width = W * dpr; // also clears it
		canvas.height = H * dpr;
		ctx.scale(dpr, dpr);

		const cx = W / 2;
		const cy = H / 2;
		const r = Math.min(W * 0.27, H * 0.33);
		const tilt = 0.5;
		const depth = 2 * Math.round(r * 0.16);
		const burst = r * 0.22 * (still ? 1 : Math.min(1, t * 2) * (1 + 0.35 * Math.sin(t * 5)));

		// The title, in the finest WordArt.
		const rainbow = ctx.createLinearGradient(W * 0.2, 0, W * 0.8, 0);
		["#f00", "#fa0", "#ff0", "#0f0", "#0af", "#f0f"].forEach((c, i) => rainbow.addColorStop(i / 5, c));
		ctx.textAlign = "center";
		ctx.font = `bold ${Math.min(52, W / 15)}px ${COMIC}`;
		ctx.fillStyle = rainbow;
		ctx.fillText("KEY INSIGHTS (3D)", cx, H * 0.1 + 16);
		ctx.lineWidth = 1;
		ctx.strokeStyle = "#fff";
		ctx.strokeText("KEY INSIGHTS (3D)", cx, H * 0.1 + 16);

		// The slices, back to front, each a stack of flat ones.
		let angle = still ? 0.4 : t * 0.5;
		const slices = SLICES.map(([label, percent, size, colour]) => {
			const from = angle;
			angle += (size / TOTAL) * Math.PI * 2;
			return { text: `${label} ${percent}`, colour, from, to: angle, mid: (from + angle) / 2 };
		}).sort((a, b) => Math.sin(a.mid) - Math.sin(b.mid));
		for (const s of slices) {
			const x = cx + Math.cos(s.mid) * burst;
			const y = cy + Math.sin(s.mid) * burst * tilt;
			for (let z = depth; z >= 0; z -= 2) {
				ctx.beginPath();
				ctx.ellipse(x, y + z, r, r * tilt, 0, s.from, s.to);
				if (donut) ctx.ellipse(x, y + z, r * 0.45, r * 0.45 * tilt, 0, s.to, s.from, true);
				else ctx.lineTo(x, y + z);
				ctx.closePath();
				ctx.fillStyle = z ? side(s.colour) : s.colour;
				ctx.fill();
			}
		}

		const px = Math.max(13, Math.min(20, W / 45));
		ctx.font = `bold ${px}px ${COMIC}`;
		for (const s of slices) {
			const cos = Math.cos(s.mid);
			const sin = Math.sin(s.mid);
			const reach = r + burst;
			const y = cy + sin * reach * tilt * 1.45 + (sin > 0 ? depth : 0);
			ctx.beginPath();
			ctx.moveTo(cx + cos * reach * 0.85, cy + sin * reach * tilt * 0.85);
			ctx.lineTo(cx + cos * reach * 1.24, y);
			ctx.stroke();
			const half = ctx.measureText(s.text).width / 2 + 6;
			const x = Math.max(half, Math.min(W - half, cx + cos * reach * 1.24 + cos * half));
			ctx.fillStyle = "#fff";
			ctx.fillRect(x - half, y - px, half * 2, px * 1.5);
			ctx.fillStyle = "#000";
			ctx.fillText(s.text, x, y + px * 0.15);
		}

		ctx.textAlign = "left";
		ctx.fillStyle = "#fff";
		ctx.font = `${px * 0.85}px ${COMIC}`;
		// Above the paperclip where the two would meet.
		NOTES.forEach((note, i) => ctx.fillText(note, 16, H - (W < 700 ? 190 : 60) + i * px * 1.2));
	};
	frame = requestAnimationFrame(draw);

	return () => {
		cancelAnimationFrame(frame);
		overlay.remove();
	};
}
