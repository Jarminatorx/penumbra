/**
 * A light's colour as its air and its bounce show it, [r, g, b] 0–1 (0.50.12). As Foundry treats a light's colour: no colour or black is untinted
 * (white light); Color Intensity is how strongly it tints, not how bright: at 0.5 (the default) and above the full
 * colour, below it mixed towards white. Black used to make the air black (gone), and Intensity scaled its brightness.
 */
export function airColor(rgb, alpha = 0.5) {
  if (!rgb || Math.max(rgb[0], rgb[1], rgb[2]) < 1 / 255) return [1, 1, 1];
  const k = Math.min(1, Math.max(0, 2 * (Number.isFinite(alpha) ? alpha : 0.5)));
  return rgb.map(v => 1 + (v - 1) * k);
}
