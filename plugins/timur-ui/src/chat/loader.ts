// Dithered swirl loader, copied from timur-sidebar (src/loader.ts) so the switcher
// shows the same one. The shape and dithering follow Paper Shaders'
// "dithering" shader (swirl, Bayer 4x4; Apache-2.0, see THIRD_PARTY_NOTICES).
// It is drawn once on the CPU into a sprite of looping frames; each loader is
// then a CSS mask stepping through that sprite over a colour or gradient.
// No WebGL contexts and no per-frame JS, so any number of loaders cost about
// as much as a CSS spinner.

const GRID = 12; // dither cells across the loader
const CELL = 3; // sprite pixels per cell (crisp at 18px on 2x screens)
const FRAMES = 40;
const SCALE = 0.45;
/** Gamma below 1 thickens the arms so the swirl reads at sidebar size. */
const GAMMA = 0.7;
/** Seconds per loop: the swirl repeats when 4t advances by 2π, t = u_time / 2. */
export const LOADER_PERIOD_S = Math.PI;
export const LOADER_CLASS = "tui-loader";

const BAYER_4X4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const fract = (x: number) => x - Math.floor(x);

function swirl(x: number, y: number, t: number): number {
  const l = Math.hypot(x, y);
  const angle = 6 * Math.atan2(y, x) + 4 * t;
  const offset = 1 / Math.pow(Math.max(l, 1e-6), 1.2) + angle / (2 * Math.PI);
  return Math.pow(smoothstep(0, 1, Math.pow(l, 1.2)) * fract(offset), GAMMA);
}

function drawSprite(): string | null {
  if (typeof document === "undefined") return null;
  const size = GRID * CELL;
  const canvas = document.createElement("canvas");
  canvas.width = size * FRAMES;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  for (let f = 0; f < FRAMES; f += 1) {
    const t = (f / FRAMES) * (Math.PI / 2);
    for (let j = 0; j < GRID; j += 1) {
      for (let i = 0; i < GRID; i += 1) {
        const nx = (i + 0.5) / GRID - 0.5;
        const ny = 0.5 - (j + 0.5) / GRID;
        if (Math.hypot(nx, ny) > 0.5) continue; // round loader
        const dither = BAYER_4X4[(j % 4) * 4 + (i % 4)]! / 16 - 0.5;
        if (swirl(nx / SCALE, ny / SCALE, t) + dither >= 0.5) {
          ctx.fillRect(f * size + i * CELL, j * CELL, CELL, CELL);
        }
      }
    }
  }
  return canvas.toDataURL("image/png");
}

let installed = false;

/** Adds the sprite and its keyframes to the page once. */
export function installLoaderStyle(): void {
  if (installed || typeof document === "undefined") return;
  installed = true;
  const sprite = drawSprite();
  if (!sprite) return;
  const style = document.createElement("style");
  style.dataset.timurUi = "loader";
  style.textContent = `
@keyframes ${LOADER_CLASS} { from { mask-position: 0 0; -webkit-mask-position: 0 0; } to { mask-position: 100% 0; -webkit-mask-position: 100% 0; } }
.${LOADER_CLASS} {
  display: inline-block;
  flex-shrink: 0;
  background: var(--tui-working-fill, var(--tui-working, var(--primary)));
  -webkit-mask-image: url(${sprite});
  mask-image: url(${sprite});
  -webkit-mask-size: ${FRAMES * 100}% 100%;
  mask-size: ${FRAMES * 100}% 100%;
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  animation: ${LOADER_CLASS} ${LOADER_PERIOD_S}s steps(${FRAMES}, jump-none) infinite;
}
@media (prefers-reduced-motion: reduce) { .${LOADER_CLASS} { animation: none; } }
`;
  document.head.appendChild(style);
}
