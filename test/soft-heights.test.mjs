// Node checks for Soft Shadows' wall heights with Slow Doors' doorway edges
// (edge.heightBounds, Slow Doors 1.22+), and Directional / Bounce skipping or
// using them. Run: node test/soft-heights.test.mjs
let fails = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else { fails++; console.log("FAIL", msg); } };

const settings = new Map();
// Wall Profile's api: walls' bounds from testBounds, with its Default Wall Height (wallProfile.defaultHeight) on a wall
// with no top, counted from its bottom or the context level's floor.
const wallProfile = { active: true, defaultHeight: 0, api: {
  getWallBounds: (w, c) => {
    const b = { bottom: -Infinity, top: Infinity, ...(w.document ?? w).testBounds };
    const h = wallProfile.defaultHeight;
    if (!Number.isFinite(b.top) && h > 0) b.top = (Number.isFinite(b.bottom) ? b.bottom : c?.level?.elevation?.base ?? 0) + h;
    return b;
  },
  eye: t => { const d = t.document ?? t; return d.elevation + (d.testHeight ?? 5 * Math.max(d.width, d.height)); }
} };
globalThis.game = { settings: { get: (m, k) => settings.get(k), register() {} }, i18n: { localize: k => k }, user: { isGM: true }, modules: { get: id => (id === "wall-profile" ? wallProfile : undefined) } };
globalThis.CONST = {
  EDGE_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 },
  WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1 }
};

// Walls: a plain one, an open door, a door 12 ft tall in Wall Profile.
const wall = (id, extra = {}) => ({ id, door: 0, ds: 0, flags: {}, ...extra });
const docs = {
  plain: wall("plain"),
  door: wall("door", { door: 1, ds: 1 }),
  tall: wall("tall", { door: 1, ds: 1, testBounds: { bottom: 0, top: 12 } })
};
const placeable = d => ({ document: d });
const edge = (id, doc, ax, ay, bx, by, extra = {}) => ({ id, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20, move: 20, object: placeable(doc), ...extra });

const plainEdge = edge("wall.plain", docs.plain, 0, 0, 100, 0);
const doorEdge = edge("wall.door", docs.door, 200, 0, 300, 0, { light: 0, move: 0 });            // the open door's own edge (passes)
const rising = edge("sd.rise", docs.door, 200, 0, 300, 0, { move: 0, heightBounds: { bottom: 4, top: Infinity } });
const sinkLow = edge("sd.sinkLow", docs.door, 200, 10, 300, 10, { move: 0, heightBounds: { bottom: 0, top: 4 } });
const above = edge("sd.above", docs.tall, 400, 0, 500, 0, { move: 0, heightBounds: { bottom: 8, top: null } });
const full = edge("sd.full", docs.door, 200, 20, 300, 20, { move: 0, heightBounds: { bottom: 0, top: Infinity } });
const far = edge("sd.far", docs.door, 5000, 0, 5100, 0, { move: 0, heightBounds: { bottom: 0, top: Infinity } });

// Slow Doors 1.42+: a glass piece that blocks nothing (light NONE), carrying a light filter: never a shadow.
const glass = edge("sd.glass", docs.door, 200, 30, 300, 30, { move: 0, light: 0, heightBounds: { bottom: 0, top: Infinity }, lightFilter: { color: "#80c0ff", transmission: 1, diffusion: 0 } });
const levelEdges = new Map([plainEdge, doorEdge, rising, sinkLow, above, full, far, glass].map(e => [e.id, e]));
globalThis.canvas = {
  dimensions: { size: 100, distance: 5 },
  edges: levelEdges,
  walls: { get: id => (docs[id] ? placeable(docs[id]) : null) },
  scene: { walls: { get: id => docs[id] ?? null } }
};

const soft = await import("../scripts/soft-shadows.js");
const { wallBounds, edgeHeightBounds, isOpenDoor, lightEdges, edgesToSegments } = soft._test;

// 1. wallBounds: the edge's own heights first; an open top takes the wall's own top.
check(edgeHeightBounds(plainEdge) === null && edgeHeightBounds(rising)?.bottom === 4, "edgeHeightBounds: only edges that carry heightBounds");
check(edgeHeightBounds(above)?.top === Infinity, "heightBounds top null → open (Infinity)");
check(edgeHeightBounds({ heightBounds: { bottom: "x", top: 4 } }) === null, "heightBounds with a bad bottom is ignored");
let b = wallBounds(rising, 0);
check(b.bottom === 4 && b.top === Infinity && b.from === "edge.heightBounds", `rising door, no default height: bottom 4, top open (${JSON.stringify(b)})`);
b = wallBounds(sinkLow, 0);
check(b.bottom === 0 && b.top === 4, "sinking door: its own finite top");
b = wallBounds(above, 0);
check(b.bottom === 8 && b.top === 12, `the wall above a doorway: top from the door's Wall Profile bounds (${JSON.stringify(b)})`);
wallProfile.defaultHeight = 10;
b = wallBounds(rising, 0);
check(b.bottom === 4 && b.top === 10, `rising door with Wall Profile's Default Wall Height 10: top 10 (${JSON.stringify(b)})`);
check(wallBounds(plainEdge, 0).top === 10 && wallBounds(plainEdge, 0).from === "wall-profile", "a plain wall gets Wall Profile's default height");
b = wallBounds(plainEdge, 0, { elevation: { base: 5 } });
check(b.top === 15, `a wall with no bottom counts the default from the light's level floor (${JSON.stringify(b)})`);
wallProfile.defaultHeight = 0;
check(wallBounds(plainEdge, 0).top === Infinity && wallBounds(plainEdge, 0).from !== "edge.heightBounds", "a plain wall without heightBounds: unchanged");

// 2. isOpenDoor: the door's own edge yes, its doorway edges no.
check(isOpenDoor(doorEdge) === true, "the open door's own edge is an open door (skipped)");
check(isOpenDoor(rising) === false && isOpenDoor(above) === false, "Slow Doors' doorway edges of an open door aren't (they block)");

// 3. lightEdges: the doorway edges are added from the level (they're never polygon edges).
const source = { shape: { edges: new Set([plainEdge]) }, level: { edges: levelEdges } };
const spec = { x: 250, y: 100, range: 600 };
const ids = r => r.edges.map(e => e.id).sort();
let r = lightEdges(source, { z: 20, floor: 0 }, spec);
check(r.from === "polygon" && ["sd.above", "sd.full", "sd.rise", "sd.sinkLow"].every(id => ids(r).includes(id)) && !ids(r).includes("sd.far") && !ids(r).includes("wall.door"),
  `light with a height: every doorway edge in range added, not the far one, not the open door's own edge (${ids(r)})`);
check(new Set(ids(r)).size === r.edges.length, "no edge added twice");
check(!ids(r).includes("sd.glass"), "glass pieces that let light through (light NONE) cast no shadow");
r = lightEdges(source, { z: null, floor: 0 }, spec);
check(JSON.stringify(ids(r)) === JSON.stringify(["sd.full", "wall.plain"]), `light with no height: only doorway edges as tall as their wall (${ids(r)})`);

// 3b. A wall exactly in line with the light (Foundry's sweep leaves it out): added back, it still casts a soft shadow.
{
  const { inLineWith } = soft._test;
  const vert = { id: "wall.inline", type: "wall", light: 20, a: { x: 250, y: -300 }, b: { x: 250, y: 0 } };
  check(inLineWith(vert, 250, 100) && !inLineWith(vert, 251, 100) && !inLineWith(vert, 250, -100), "inLineWith: on the wall's line beyond its end only (not off it, not on the wall)");
  levelEdges.set(vert.id, vert);
  const got = lightEdges(source, { z: null, floor: 0 }, spec);
  check(got.edges.includes(vert), `a wall seen exactly edge-on is added (${got.edges.map(e => e.id)})`);
  check(!lightEdges(source, { z: null, floor: 0 }, { ...spec, x: 251 }).edges.includes(vert), "…and only then (Foundry's own sweep has it otherwise)");
  levelEdges.delete(vert.id);
}

// 4. edgesToSegments: rising door lets light under it, sinking door has a finite top.
const k = 100 / 5;
const seg = (e, heights, from = "polygon") => edgesToSegments([e], from, heights)[0];
let s = seg(rising, { z: 20, floor: 0 });
check(s && s.botA === 4 * k && s.topA === Infinity, `rising door: light passes under it (botA ${s?.botA}, topA ${s?.topA})`);
s = seg(sinkLow, { z: 20, floor: 0 });
check(s && s.topA === 4 * k && s.botA === -Infinity, `sinking door: a finite top (topA ${s?.topA})`);
check(seg(rising, { z: null, floor: 0 }, "level") === undefined && seg(full, { z: null, floor: 0 }, "level") !== undefined,
  "edges from the level, light with no height: a partial doorway edge passes light, a full one stops it");

// 5. Directional: not a full-height wall in its parallel shape (Soft Shadows' mask draws its shadow).
const fs = await import("node:fs");
const dirSrc = fs.readFileSync(new URL("../scripts/directional.js", import.meta.url), "utf8");
check(/if \(edge\.heightBounds\) \{[\s\S]{0,200}if \(!heightEdges \|\| edge\.lightFilter/.test(dirSrc) && /heightEdges: !soft/.test(dirSrc),
  "directional: doorway edges left out of the parallel lit shape when softened; without soft shadows those on the floor count as walls (glass never)");

// 6. Moving edges (any module's): new or moved in the last 500 ms = moving; the canvas's edges at the start are static.
{
  const { isDynamicEdge, settleEdges } = soft._test;
  settleEdges();
  const t = 1e6;
  check(isDynamicEdge(plainEdge, t) === false && isDynamicEdge(rising, t) === false, "edges present at the start are static (heightBounds alone doesn't make an edge moving)");
  const panel = { id: "any-module.panel", a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, light: 20 };
  check(isDynamicEdge(panel, t) === true, "a new edge is moving");
  check(isDynamicEdge(panel, t + 100) === true, "…for a while");
  panel.b = { x: 55, y: 0 };
  check(isDynamicEdge(panel, t + 200) === true && isDynamicEdge(panel, t + 600) === true, "an edge that moves stays moving");
  check(isDynamicEdge(panel, t + 800) === false, "…and folds back into the static walls once it stays put (500 ms)");
  plainEdge.b = { x: 110, y: 0 };
  check(isDynamicEdge(plainEdge, t + 900) === true, "a static edge that moves becomes moving");
  plainEdge.b = { x: 100, y: 0 };
}

// 5. Lights without soft shadows: Slow Doors' door panels (heightBounds, kept out of Foundry's sweep) cut the
//    hard shape, so a moving door shadows them too.
{
  const { createRequire } = await import("node:module");
  const Clipper = createRequire(import.meta.url)("clipper-lib");
  globalThis.CONST ??= {};
  const near = soft.heightBlockers([plainEdge, rising, sinkLow, above, full, far, glass], 0, 250, -100, 600).map(e => e.id);
  check(JSON.stringify(near.sort()) === JSON.stringify(["sd.full", "sd.sinkLow"]),
    `door panels standing on the floor, in range, not glass, not raised (${near})`);
  // A square light 1000 px wide round (0, 0); a panel 100 px to its right, 200 px long: a wedge is cut out behind it.
  const sq = [-500, -500, 500, -500, 500, 500, -500, 500];
  const panel = { a: { x: 100, y: -100 }, b: { x: 100, y: 100 } };
  const cut = soft.cutPolygon(sq, 0, 0, [panel], 1000, Clipper);
  const area = p => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return Math.abs(a / 2); };
  const inside = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const [xi, yi, xj, yj] = [p[i], p[i + 1], p[j], p[j + 1]]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  check(Math.abs(area(cut) - (1e6 - (200 + 1000) / 2 * 400)) < 2e3 && !inside(cut, 300, 0) && inside(cut, -300, 0) && inside(cut, 50, 0),
    `the hard shape loses the wedge behind the panel (area ${area(cut).toFixed(0)}; behind it lit: ${inside(cut, 300, 0)})`);
  check(soft.cutPolygon(sq, 0, 0, [], 1000, Clipper) === sq, "no panels: the shape is left as it is");
}

// 0.39: Bulb Size 0 is the smallest bulb, not soft shadows off.
{
  const { lightConfig } = soft._test;
  settings.set("softShadows.bulbSize", 0.5); settings.set("softShadows.directionalSize", 1); settings.set("softShadows.shadowStrength", 0.85);
  const src = flags => ({ data: {}, object: { document: { documentName: "AmbientLight", uuid: "x", flags: { penumbra: flags } } } });
  const zero = lightConfig(src({ shadows: { bulb: 0 } })), small = lightConfig(src({ shadows: { bulb: 0.05 } }));
  const dir0 = lightConfig(src({ directional: { altitude: 45 }, shadows: { size: 0 } }));
  check(zero.on && zero.size === soft.MIN_BULB && zero.size > 0 && zero.size < small.size, `Bulb Size 0: the smallest bulb, still soft, sharper than 0.05 (${zero.size} vs ${small.size})`);
  check(dir0.on && dir0.size === soft.MIN_BULB_DEG, `a directional light's angular size 0: the smallest disc (${dir0.size})`);
}

// 0.52.8: the token Foundry tests a point of (at its elevation + half its height: 2.5 ft for a 1x1 token) gives its eye:
// its elevation + its height (Wall Profile's eye here); a flying one counts from its own elevation.
{
  const { eyeAt } = soft._test;
  const tok = (x, y, elevation, h) => ({ document: { x, y, width: 1, height: 1, elevation, testHeight: h } });
  canvas.tokens = { placeables: [tok(0, 0, 0, 12), tok(200, 0, 10, 5), tok(400, 0, 0, 2)] };
  const giant = eyeAt(50, 50, 2.5), flyer = eyeAt(250, 50, 12.5), small = eyeAt(450, 50, 2.5), none = eyeAt(900, 50, 2.5), above = eyeAt(50, 50, 40);
  check(giant === 12 && flyer === 15 && small === 2 && none === 2.5 && above === 40,
    `eye from the token tested at its middle: a 12 ft giant 12, flying 10 ft + 5 = 15, a 2 ft one 2; no token there or out of its span: as given (${[giant, flyer, small, none, above]})`);
  delete canvas.tokens;
}
// spanCover: one rule for how much of a light's height range a wall covers, to within 1e-6.
{
  const { spanCover } = soft;
  const c = (bottom, top, floor, z) => spanCover({ bottom, top }, floor, z);
  check(c(10, 20, 0, 10) === "none" && c(10 - 1e-7, 20, 0, 10) === "none" && c(10 - 1e-5, 20, 0, 10) === "partial", "none: bottom at the bulb, to within 1e-6");
  check(c(-5, 0, 0, 10) === "none" && c(-5, 1e-7, 0, 10) === "none" && c(-5, 1e-5, 0, 10) === "partial", "none: top at the floor, to within 1e-6");
  check(c(-Infinity, -2, 0, 10) === "none", "none: a wall wholly below the floor");
  check(c(0, 10, 0, 10) === "full" && c(1e-7, 10 - 1e-7, 0, 10) === "full" && c(-Infinity, Infinity, 0, 10) === "full", "full: floor to bulb, to within 1e-6");
  check(c(1e-5, 10, 0, 10) === "partial" && c(0, 10 - 1e-5, 0, 10) === "partial", "partial: raised or low by more than 1e-6");
  check(c(0, 1e9, 0, null) === "partial" && c(0, Infinity, 0, null) === "full" && c(0, Infinity, 0, Infinity) === "full", "z null or Infinity: full only for a top of Infinity");
}

// Slow Doors' heightBounds edges with Wall Profile off: a full-height panel stops a light with no height, a raised one doesn't.
{
  const active = wallProfile.active;
  wallProfile.active = false;
  const got = lightEdges(source, { z: null, floor: 0 }, spec).edges.map(e => e.id);
  check(got.includes("sd.full") && !got.includes("sd.rise") && !got.includes("sd.above"), `Wall Profile off: only the full-height doorway edge (${got})`);
  check(wallBounds(above, 0).top === Infinity && wallBounds(above, 0).bottom === 8, "Wall Profile off: an open heightBounds top is as tall as the sky");
  wallProfile.active = active;
}

// The Wall Profile adapter: Advanced Vision off, a wall with no scene, an api that throws.
{
  const WP = await import("../scripts/compat/wall-profile.js");
  const api = wallProfile.api, scenes = [], contexts = [];
  wallProfile.api = { ...api, heightsApply: scene => { scenes.push(scene); return scene?.off !== true; }, getWallBounds: (w, c) => { contexts.push(c); return { bottom: 1, top: 9 }; } };
  const scene = { off: false };
  let b = WP.getWallBounds({ parent: scene }, { level: "L" });
  check(b.bottom === 1 && b.top === 9 && b.from === "wall-profile" && scenes.at(-1) === scene && contexts.at(-1)?.level === "L", "a wall in a scene: its scene asked, the context passed on, from Wall Profile");
  WP.getWallBounds({ id: "loose" });
  check(scenes.at(-1) === undefined && scenes.length === 2, "a wall with no parent: undefined passed, so Wall Profile falls back to the viewed scene");
  scene.off = true;
  b = WP.getWallBounds({ parent: scene });
  check(b.bottom === -Infinity && b.top === Infinity && b.from === "full height", "Advanced Vision off: full height");
  const errors = [], error = console.error;
  console.error = (...a) => errors.push(a);
  wallProfile.api = { ...api, eye: () => { throw new Error("broken"); } };
  const t = { document: { elevation: 0, width: 1, height: 1 } };
  check(WP.eyeOf(t) === null && WP.eyeOf(t) === null && errors.length === 1, `an api that throws: undefined each time, logged once (${errors.length})`);
  console.error = error;
  wallProfile.api = api;
}
console.log(fails ? `soft heights: ${fails} FAILED` : `soft heights: ${passes} passed`);
process.exit(fails ? 1 : 0);
