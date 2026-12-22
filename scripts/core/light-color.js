// A light's colour as its air and bounce show it, [r, g, b] 0–1. As Foundry: black or no colour is white light;
// Color Intensity below 0.5 mixes the colour towards white.
export function airColor(rgb, alpha = 0.5) {
  if (!rgb || Math.max(rgb[0], rgb[1], rgb[2]) < 1 / 255) return [1, 1, 1];
  const k = Math.min(1, Math.max(0, 2 * (Number.isFinite(alpha) ? alpha : 0.5)));
  return rgb.map(v => 1 + (v - 1) * k);
}
