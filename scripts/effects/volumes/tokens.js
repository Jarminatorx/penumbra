import { pointInPolygon } from "../../core/polygon.js";
import { beamCoverage, beamOver, roundUp } from "../../core/volume-geometry.js";
import { pxPerUnit } from "../../host/scene/canvas.js";
import { dropTarget, sizedTarget } from "../../host/render/gpu.js";
import { tokenHeight } from "../../host/walls/heights.js";
import { entriesById, entryCount } from "./entries.js";
import { TOKEN_SHOW } from "./shader.js";
import { intersectRect } from "../../../node_modules/panel-kit/lib/rect.js";

let cut = null;

export const cutTarget = () => cut?.rt ?? null;
export const cutSprites = () => cut?.sprites ?? [];

export function disposeTokens() {
  if (!cut) return;
  dropTarget(cut.rt);
  cut.box.destroy({ children: true });
  cut = null;
}

// Over each token the air is lessened by its silhouette: a token in the air keeps TOKEN_SHOW of itself.
// One texture holds the silhouettes in view at screen resolution (alpha = how much air goes), redrawn only when the view or a token changes.
const CUT_MAX = 4096;
export const NO_CUT = { uTokenOn: 0 };
export function tokenCut(view, scale) {
  const tokens = canvas.tokens?.placeables ?? [];
  if (!tokens.length || !view || !entryCount()) return null;
  const st = (cut ??= { box: new PIXI.Container(), sprites: [], rt: null, key: null, rect: new Float32Array(4) });
  const ppu = pxPerUnit() || 1;
  const inv = canvas.stage?.worldTransform ? canvas.stage.worldTransform.clone().invert() : new PIXI.Matrix();
  const parts = [];
  for (const t of tokens) {
    const m = t?.mesh;
    if (!m || m.destroyed || !m.texture || t.visible === false || m.visible === false || m.renderable === false) continue;
    const c = t.center ?? { x: t.x + t.w / 2, y: t.y + t.h / 2 };
    if (!intersectRect([c.x - 1, c.y - 1, 2, 2], view)) continue;
    const bottom = Number(t.document?.elevation) || 0;
    const top = bottom + tokenHeight(t.document);
    // In the beam: the air over it, lit. Under the beam: the air over it, unlit. Above the beam: none of the air.
    let cover = 0, over = 0;
    for (const [, e] of entriesById()) {
      if (!e.rect || !intersectRect([c.x - 1, c.y - 1, 2, 2], e.rect) || (e.maskPts && !pointInPolygon(e.maskPts, c.x, c.y))) continue;
      cover = Math.max(cover, beamCoverage(e, c.x, c.y, bottom, top, ppu));
      if (cover < 1) over = Math.max(over, beamOver(e, c.x, c.y, top, ppu));
      if (cover >= 1) break;
    }
    const airOver = Math.max(cover, over);
    const cutBy = 1 - (1 - TOKEN_SHOW) * airOver;
    parts.push({ m, cutBy, lit: cover, M: inv.clone().append(m.worldTransform) });
  }
  if (!parts.length) return null;
  const pad = 4;
  const x = view[0] - pad, y = view[1] - pad, w = view[2] + 2 * pad, h = view[3] + 2 * pad;
  const k = Math.min(scale, CUT_MAX / Math.max(w, h));
  const W = roundUp(Math.max(1, Math.ceil(w * k)), 16), H = roundUp(Math.max(1, Math.ceil(h * k)), 16);
  const key = `${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${W}x${H}|` + parts.map(p => `${p.M.a.toFixed(3)},${p.M.b.toFixed(3)},${p.M.tx.toFixed(1)},${p.M.ty.toFixed(1)},${p.cutBy.toFixed(2)},${p.lit.toFixed(2)},${p.m.tint},${p.m.texture.baseTexture.uid}`).join(";");
  if (key !== st.key) {
    st.key = key;
    st.rt = sizedTarget(st.rt, W, H);
    while (st.sprites.length < parts.length) { const sp = new PIXI.Sprite(); st.sprites.push(sp); st.box.addChild(sp); }
    st.sprites.forEach((sp, i) => {
      const p = parts[i];
      sp.visible = !!p;
      if (!p) return;
      sp.texture = p.m.texture;
      sp.anchor.set(p.m.anchor?.x ?? 0, p.m.anchor?.y ?? 0);
      sp.transform.setFromMatrix(p.M);
      sp.alpha = p.cutBy;
      // The sprite's alpha scales its colours too: the tint takes that out, so they hold the lit token × TOKEN_SHOW.
      const k = Math.min(1, Math.max(0, p.lit)) * TOKEN_SHOW / p.cutBy;
      const own = new PIXI.Color(p.m.tint).toNumber();
      const ch = sh => Math.round(((own >> sh) & 255) * k);
      sp.tint = (ch(16) << 16) | (ch(8) << 8) | ch(0);
    });
    canvas.app.renderer.render(st.box, { renderTexture: st.rt, clear: true, transform: new PIXI.Matrix(W / w, 0, 0, H / h, -x * W / w, -y * H / h) });
    st.rect[0] = x; st.rect[1] = y; st.rect[2] = w; st.rect[3] = h;
  }
  return { uTokenOn: 1, uTokenCut: st.rt, uTokenRect: st.rect };
}
