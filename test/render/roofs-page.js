// The page's part of soft-pixi.test.js for roofs: a closed room with walls of no height, a roof at 10 ft with a hole and
// an island in it, a second roof at 20 ft over part of the hole, and a wall inside the room. 20 px a foot; the light
// comes from the north at 45 degrees, so a shadow falls as far south as its roof is high.
import { parallelLitPolygon } from "/scripts/core/directional-geometry.js";
import { pointInPolygon } from "/scripts/core/polygon.js";

const box = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
const ROOM = box(-300, -200, 300, 250), HOLE = box(-150, -180, 150, -20), ISLAND = box(-40, -120, 0, -60);
const LOW = { key: "low", elevation: 10, rings: [ROOM, HOLE, ISLAND] };
const HIGH = { key: "high", elevation: 20, rings: [box(60, -400, 200, -260)] };
const WALLS = [[-300, -200, 300, -200], [300, -200, 300, 250], [300, 250, -300, 250], [-300, 250, -300, -200], [-120, 80, -60, 80]];
const SCENE = [-500, -500, 1000, 1000];
const D = 1e5, FAR = [0, -1, D], bulbOf = degrees => D * Math.tan(degrees * Math.PI / 180);

// Follows one ray from the floor to the light: null within `near` px of any edge, where a soft or stepped edge may differ.
function rayLit(x, y, near) {
  const at = z => y - z;
  let cap = -Infinity;
  for (const s of [LOW, HIGH]) {
    const z = s.elevation * 20, inside = s.rings.filter(r => pointInPolygon(r, x, at(z))).length;
    for (const [dx, dy] of [[near, 0], [-near, 0], [0, near], [0, -near]]) if (s.rings.filter(r => pointInPolygon(r, x + dx, at(z) + dy)).length !== inside) return null;
    if (inside % 2) return false;
    if (inside) cap = Math.max(cap, z);
  }
  let lit = true;
  for (const [ax, ay, bx, by] of WALLS) {
    if (ax === bx) { if (Math.abs(x - ax) < near) return null; continue; }
    if (Math.abs(y - ay) < near || Math.abs(x - ax) < near || Math.abs(x - bx) < near) return null;
    const rise = y - ay;
    if (rise < 0 || x < Math.min(ax, bx) || x > Math.max(ax, bx)) continue;
    if (cap > -Infinity && Math.abs(rise - cap) < near) return null;
    if (cap === -Infinity || rise < cap) lit = false;
  }
  return lit;
}

export async function roofs({ api, geo, soft, Base, stand, recordLightType, descriptorOf, finishShapes, settleEdges }) {
  canvas.edges.clear();
  WALLS.forEach(([ax, ay, bx, by], i) => canvas.edges.set(`r${i}`, { id: `r${i}`, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20, direction: 0 }));
  settleEdges();
  let surfaces = [LOW, HIGH], bulb = bulbOf(0.05);
  recordLightType({
    ...stand, id: "roofed", sizeUnit: "deg",
    softSpec: () => ({ x: 0, y: -D, farDir: FAR, bulb, range: D + 5000, heights: { z: D / 20, floor: 0 }, rect: SCENE, maxTexels: 1000,
      surfaces, lit: box(-500, -500, 500, 500), detect: "hard", hull: true, skipBounds: true })
  });
  class Roofed extends Base {
    constructor(...args) { super(...args); descriptorOf(this).lightType = "roofed"; }
    _createShapes() {
      super._createShapes();
      this.shape.points = parallelLitPolygon({ x: -500, y: -500, width: 1000, height: 1000 }, 270, WALLS.map(([ax, ay, bx, by]) => ({ ax, ay, bx, by })));
      finishShapes(this);
    }
  }
  const light = new Roofed({ sourceId: "AmbientLight.roofed" });
  const draw = () => { light.initialize({ x: 0, y: -900, bright: 2500, dim: 2500, elevation: 0, walls: true, angle: 360, disabled: false }); light.draw(); api.flush(); };
  draw();
  const others = new Map(canvas.effects.lightSources);
  canvas.effects.lightSources.clear();
  canvas.effects.lightSources.set(light.sourceId, light);

  const rt = api.maskFor(light), [rx, ry, rw, rh] = api.maskRect(light), px = canvas.app.renderer.extract.pixels(rt);
  const parts = soft._test.stateOf(light).maskParts;
  const out = { checked: 0, maskOff: 0, shareOff: 0 };
  for (let j = 0; j < rt.height; j += 5) for (let i = 0; i < rt.width; i += 5) {
    const x = rx + (i + 0.5) / rt.width * rw, y = ry + (j + 0.5) / rt.height * rh;
    if (Math.abs(x) > 490 || Math.abs(y) > 490) continue;
    const truth = rayLit(x, y, 6);
    if (truth === null) continue;
    const o = (j * rt.width + i) * 4;
    out.checked++;
    if (Math.abs(geo.combineMask(px[o] / 255, px[o + 1] / 255) * (1 - px[o + 2] / 255) - truth) > 0.05) out.maskOff++;
    if (Math.abs(geo.litShare(parts, x, y) - truth) > 0.05) out.shareOff++;
  }

  const lit = (x, y, elevation = 0) => canvas.effects.testInsideLight({ x, y, elevation });
  window.__surfaces = surfaces;
  out.tokens = {
    hole: lit(-20, 40), solid: lit(-250, 100), island: lit(-20, 110), secondRoof: lit(100, 100), wallShadow: lit(-90, 95),
    onRoof: lit(-250, 100, 10), outside: lit(400, 0)
  };
  window.__surfaces = null;

  const vision = new PIXI.Container();
  soft._test.syncSoftVision({ light: vision });
  const seen = PIXI.RenderTexture.create({ width: 100, height: 100 });
  canvas.app.renderer.render(vision, { renderTexture: seen, clear: true, transform: new PIXI.Matrix(0.1, 0, 0, 0.1, 50, 50) });
  const sp = canvas.app.renderer.extract.pixels(seen), at = (x, y) => sp[(Math.floor(50 + y / 10) * 100 + Math.floor(50 + x / 10)) * 4] / 255;
  out.seen = { hole: at(-20, 40), solid: at(-250, 100) };

  // The same with a big bulb: the picture's soft edges against the rules'.
  bulb = bulbOf(2);
  draw();
  {
    const rt = api.maskFor(light), [rx, ry, rw, rh] = api.maskRect(light), px = canvas.app.renderer.extract.pixels(rt), parts = soft._test.stateOf(light).maskParts;
    out.soft = { between: 0, worst: 0, sum: 0, n: 0 };
    for (let j = 0; j < rt.height; j += 3) for (let i = 0; i < rt.width; i += 3) {
      const x = rx + (i + 0.5) / rt.width * rw, y = ry + (j + 0.5) / rt.height * rh, o = (j * rt.width + i) * 4;
      if (Math.abs(x) > 490 || Math.abs(y) > 490) continue;
      const seen = geo.combineMask(px[o] / 255, px[o + 1] / 255) * (1 - px[o + 2] / 255), share = geo.litShare(parts, x, y), off = Math.abs(seen - share);
      if (share > 0.05 && share < 0.95) out.soft.between++;
      if (off > 0.05) (out.soft.bad ??= []).push([x, y, seen, share].map(v => +v.toFixed(2)));
      out.soft.worst = Math.max(out.soft.worst, off); out.soft.sum += off; out.soft.n++;
    }
    out.soft.badCount = out.soft.bad?.length ?? 0; out.soft.bad = out.soft.bad?.slice(0, 12);
  }
  bulb = bulbOf(0.05);

  surfaces = [];
  draw();
  out.gone = { hole: lit(-20, 40), roofs: soft._test.stateOf(light).roofs };
  surfaces = [{ ...LOW, elevation: 15 }];
  draw();
  out.raised = { oldPlace: lit(100, 20), newPlace: lit(100, 220) };

  light.destroy();

  // A lamp and a spotlight over the lower roof, their surfaces from Foundry's own list, in the same closed room.
  const kept = canvas.scene, asSurface = ({ key, elevation, rings }) => ({ key, elevation, region: { polygons: rings.map(points => ({ points })) } });
  let z = 20;
  canvas.scene = { ...kept, getSurfaces: () => [asSurface(LOW)] };
  recordLightType({ ...stand, id: "roofLamp", sizeUnit: "px", softSpec: (source, base) => ({ bulb: 15, heights: { ...base.heights, z, floor: 0, on: true } }) });
  recordLightType({
    ...stand, id: "roofSpot", sizeUnit: "px", clipShape: (source, flat) => flat.map((v, i) => (i % 2 ? Math.max(-150, Math.min(250, v)) : Math.max(-100, Math.min(100, v)))),
    softSpec: (source, base) => ({ bulb: 15, heights: { ...base.heights, z, floor: 0, on: true }, rect: [-102, -152, 204, 404] })
  });
  class Lamp extends Base {
    constructor(options) { super(options); descriptorOf(this).lightType = options.type; }
    _createShapes() { super._createShapes(); finishShapes(this); }
  }
  const lampRun = (type, x, y) => {
    canvas.effects.lightSources.clear();
    const lamp = new Lamp({ sourceId: `AmbientLight.${type}`, type });
    canvas.effects.lightSources.set(lamp.sourceId, lamp);
    const show = () => { lamp.initialize({ x, y, bright: 300, dim: 600, elevation: type === "roofSpot" ? 0 : z, walls: true, angle: 360, disabled: false }); lamp.draw(); api.flush(); };
    show();
    const rt = api.maskFor(lamp), [rx, ry, rw, rh] = api.maskRect(lamp), px = canvas.app.renderer.extract.pixels(rt), parts = soft._test.stateOf(lamp).maskParts;
    const seen = { roofs: parts.roofs?.surfaces.length ?? 0, n: 0, lit: 0, dark: 0, between: 0, badCount: 0, bad: [], sealed: 0 };
    for (let j = 0; j < rt.height; j += 3) for (let i = 0; i < rt.width; i += 3) {
      const wx = rx + (i + 0.5) / rt.width * rw, wy = ry + (j + 0.5) / rt.height * rh, o = (j * rt.width + i) * 4;
      const drawn = geo.combineMask(px[o] / 255, px[o + 1] / 255) * (1 - px[o + 2] / 255), share = geo.litShare(parts, wx, wy);
      // Texels on a sealed room's own wall line fall either way.
      if (WALLS.some(([ax, ay, bx, by]) => (ax === bx ? Math.abs(wx - ax) < 3 : Math.abs(wy - ay) < 3))) continue;
      seen.n++;
      if (share > 0.95) seen.lit++; else if (share < 0.05) seen.dark++; else seen.between++;
      if (Math.abs(drawn - share) > 0.06) { seen.badCount++; if (seen.bad.length < 10) seen.bad.push([wx, wy, drawn, share].map(v => +v.toFixed(2))); }
    }
    window.__surfaces = [LOW];
    seen.at = (px, py, elevation = 0) => canvas.effects.testInsideLight({ x: px, y: py, elevation });
    seen.show = show;
    seen.lamp = lamp;
    return seen;
  };
  const report = ({ at, show, lamp, ...rest }, tokens) => { lamp.destroy(); window.__surfaces = null; return { ...rest, tokens }; };
  {
    // From (-100, -100) at 20 ft, the hole at 10 ft falls at twice its size round the lamp: x from -200 to 400, y from -260 to 60.
    const s = lampRun("roofLamp", -100, -100);
    // Bounce's lit cells: the hole's light lies outside the lamp's hard shape, a 120 px square round it here.
    const { lampLitCells } = await import("/scripts/effects/bounce/emitters.js"), { simpleGrid } = await import("/scripts/core/bounce/simple.js");
    const grid = simpleGrid({ rect: { x: -500, y: -500, width: 1000, height: 1000 }, walls: [], g: 100 }), cells = lampLitCells(grid, s.lamp);
    const cell = (x, y) => cells[Math.floor((y + 500) / grid.cell) * grid.w + Math.floor((x + 500) / grid.cell)];
    out.lampCells = { patch: cell(210, 20), solid: cell(-250, 110), farRoom: cell(-250, 220) };
    out.lamp = report(s, { hole: s.at(-150, 20), solid: s.at(-250, 100), island: s.at(60, -80), onRoof: s.at(-250, 100, 12), farThroughHole: s.at(200, 30), pastReach: s.at(-100, 700) });
    z = 5;
    const under = lampRun("roofLamp", -200, -100);
    out.lampUnder = report(under, { floor: under.at(-240, -60), onRoof: under.at(-240, -60, 12) });
    z = 20;
    const spot = lampRun("roofSpot", -100, -100);
    out.spot = report(spot, { hole: spot.at(-90, 20), solid: spot.at(-90, 150), onRoof: spot.at(-90, 150, 12), pastPool: spot.at(250, 20) });
  }
  canvas.scene = kept;
  canvas.effects.lightSources.clear();
  for (const [k, v] of others) canvas.effects.lightSources.set(k, v);
  if (window.__roofPicture) out.picture = { w: rt.width, h: rt.height, px: [...px] };
  return out;
}
