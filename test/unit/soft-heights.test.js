// Soft Shadows' wall heights with Slow Doors' doorway edges (edge.heightBounds, Slow Doors 1.22+),
// and Directional / Bounce skipping or using them.
import fs from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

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

const soft = await import("../../scripts/soft-shadows.js");
const { wallBounds, edgeHeightBounds, isOpenDoor, lightEdges, edgesToSegments } = soft._test;

describe("wallBounds: the edge's own heights first; an open top takes the wall's own top", () => {
  test("edgeHeightBounds: only edges that carry heightBounds", () => {
    expect(edgeHeightBounds(plainEdge)).toBe(null);
    expect(edgeHeightBounds(rising).bottom).toBe(4);
  });
  test("heightBounds top null → open (Infinity)", () => {
    expect(edgeHeightBounds(above).top).toBe(Infinity);
  });
  test("heightBounds with a bad bottom is ignored", () => {
    expect(edgeHeightBounds({ heightBounds: { bottom: "x", top: 4 } })).toBe(null);
  });
  test("rising door, no default height: bottom 4, top open", () => {
    expect(wallBounds(rising, 0)).toMatchObject({ bottom: 4, top: Infinity, from: "edge.heightBounds" });
  });
  test("sinking door: its own finite top", () => {
    const b = wallBounds(sinkLow, 0);
    expect(b.bottom).toBe(0);
    expect(b.top).toBe(4);
  });
  test("the wall above a doorway: top from the door's Wall Profile bounds", () => {
    const b = wallBounds(above, 0);
    expect(b.bottom).toBe(8);
    expect(b.top).toBe(12);
  });

  describe("Wall Profile's Default Wall Height 10", () => {
    beforeAll(() => { wallProfile.defaultHeight = 10; });
    afterAll(() => { wallProfile.defaultHeight = 0; });
    test("rising door: top 10", () => {
      const b = wallBounds(rising, 0);
      expect(b.bottom).toBe(4);
      expect(b.top).toBe(10);
    });
    test("a plain wall gets Wall Profile's default height", () => {
      expect(wallBounds(plainEdge, 0).top).toBe(10);
      expect(wallBounds(plainEdge, 0).from).toBe("wall-profile");
    });
    test("a wall with no bottom counts the default from the light's level floor", () => {
      expect(wallBounds(plainEdge, 0, { elevation: { base: 5 } }).top).toBe(15);
    });
  });

  test("a plain wall without heightBounds: unchanged", () => {
    expect(wallBounds(plainEdge, 0).top).toBe(Infinity);
    expect(wallBounds(plainEdge, 0).from).not.toBe("edge.heightBounds");
  });
});

describe("isOpenDoor: the door's own edge yes, its doorway edges no", () => {
  test("the open door's own edge is an open door (skipped)", () => {
    expect(isOpenDoor(doorEdge)).toBe(true);
  });
  test("Slow Doors' doorway edges of an open door aren't (they block)", () => {
    expect(isOpenDoor(rising)).toBe(false);
    expect(isOpenDoor(above)).toBe(false);
  });
});

// The doorway edges are added from the level (they're never polygon edges).
describe("lightEdges", () => {
  const source = { shape: { edges: new Set([plainEdge]) }, level: { edges: levelEdges } };
  const spec = { x: 250, y: 100, range: 600 };
  const ids = r => r.edges.map(e => e.id).sort();

  test("light with a height: every doorway edge in range added, not the far one, not the open door's own edge", () => {
    const r = lightEdges(source, { z: 20, floor: 0 }, spec);
    expect(r.from).toBe("polygon");
    for (const id of ["sd.above", "sd.full", "sd.rise", "sd.sinkLow"]) expect(ids(r), id).toContain(id);
    expect(ids(r)).not.toContain("sd.far");
    expect(ids(r)).not.toContain("wall.door");
  });
  test("no edge added twice", () => {
    const r = lightEdges(source, { z: 20, floor: 0 }, spec);
    expect(new Set(ids(r)).size).toBe(r.edges.length);
  });
  test("glass pieces that let light through (light NONE) cast no shadow", () => {
    const r = lightEdges(source, { z: 20, floor: 0 }, spec);
    expect(ids(r)).not.toContain("sd.glass");
  });
  test("light with no height: only doorway edges as tall as their wall", () => {
    const r = lightEdges(source, { z: null, floor: 0 }, spec);
    expect(ids(r)).toStrictEqual(["sd.full", "wall.plain"]);
  });

  // A wall exactly in line with the light (Foundry's sweep leaves it out): added back, it still casts a soft shadow.
  describe("a wall exactly in line with the light", () => {
    const { inLineWith } = soft._test;
    const vert = { id: "wall.inline", type: "wall", light: 20, a: { x: 250, y: -300 }, b: { x: 250, y: 0 } };
    beforeAll(() => { levelEdges.set(vert.id, vert); });
    afterAll(() => { levelEdges.delete(vert.id); });
    test("inLineWith: on the wall's line beyond its end only (not off it, not on the wall)", () => {
      expect(inLineWith(vert, 250, 100)).toBeTruthy();
      expect(inLineWith(vert, 251, 100)).toBeFalsy();
      expect(inLineWith(vert, 250, -100)).toBeFalsy();
    });
    test("a wall seen exactly edge-on is added", () => {
      const got = lightEdges(source, { z: null, floor: 0 }, spec);
      expect(got.edges, `${got.edges.map(e => e.id)}`).toContain(vert);
    });
    test("…and only then (Foundry's own sweep has it otherwise)", () => {
      expect(lightEdges(source, { z: null, floor: 0 }, { ...spec, x: 251 }).edges).not.toContain(vert);
    });
  });

  describe("Slow Doors' heightBounds edges with Wall Profile off: a full-height panel stops a light with no height, a raised one doesn't", () => {
    beforeAll(() => { wallProfile.active = false; });
    afterAll(() => { wallProfile.active = true; });
    test("only the full-height doorway edge", () => {
      const got = lightEdges(source, { z: null, floor: 0 }, spec).edges.map(e => e.id);
      expect(got).toContain("sd.full");
      expect(got).not.toContain("sd.rise");
      expect(got).not.toContain("sd.above");
    });
    test("an open heightBounds top is as tall as the sky", () => {
      expect(wallBounds(above, 0).top).toBe(Infinity);
      expect(wallBounds(above, 0).bottom).toBe(8);
    });
  });
});

describe("edgesToSegments: rising door lets light under it, sinking door has a finite top", () => {
  const k = 100 / 5;
  const seg = (e, heights, from = "polygon") => edgesToSegments([e], from, heights)[0];
  test("rising door: light passes under it", () => {
    const s = seg(rising, { z: 20, floor: 0 });
    expect(s.botA).toBe(4 * k);
    expect(s.topA).toBe(Infinity);
  });
  test("sinking door: a finite top", () => {
    const s = seg(sinkLow, { z: 20, floor: 0 });
    expect(s.topA).toBe(4 * k);
    expect(s.botA).toBe(-Infinity);
  });
  test("edges from the level, light with no height: a partial doorway edge passes light, a full one stops it", () => {
    expect(seg(rising, { z: null, floor: 0 }, "level")).toBeUndefined();
    expect(seg(full, { z: null, floor: 0 }, "level")).toBeDefined();
  });
});

// Soft Shadows' mask draws the shadow of a doorway edge, so Directional leaves it out of the parallel shape.
describe("directional: doorway edges in the parallel lit shape", () => {
  let collectSegments;
  beforeAll(async () => {
    Math.toRadians ??= deg => deg * Math.PI / 180;
    ({ collectSegments } = (await import("../../scripts/directional.js"))._test);
  });
  const sweep = { edges: new Set([plainEdge, rising, sinkLow, full, glass]) };
  const ids = r => r.used.map(e => e.id).sort();

  test("softened: every doorway edge is left out", () => {
    expect(ids(collectSegments(sweep, 90, levelEdges))).toStrictEqual(["wall.plain"]);
  });
  test("without soft shadows: those standing on the floor count as walls; raised ones and glass pass", () => {
    expect(ids(collectSegments(sweep, 90, levelEdges, { heightEdges: true, floor: 0 }))).toStrictEqual(["sd.far", "sd.full", "sd.sinkLow", "wall.plain"]);
  });
  test("without soft shadows: doorway edges the sweep lacks come from the level, plain walls do not", () => {
    const got = ids(collectSegments({ edges: new Set([plainEdge]) }, 90, levelEdges, { heightEdges: true, floor: 0 }));
    expect(got).toStrictEqual(["sd.far", "sd.full", "sd.sinkLow", "wall.plain"]);
  });
  test("a floor above the door's bottom still counts it as standing on the floor", () => {
    expect(ids(collectSegments({ edges: new Set([rising]) }, 90, new Map([[rising.id, rising]]), { heightEdges: true, floor: 4 }))).toStrictEqual(["sd.rise"]);
  });
  test("Directional softens its doorway edges only when Soft Shadows does not", () => {
    expect(fs.readFileSync(new URL("../../scripts/directional.js", import.meta.url), "utf8")).toMatch(/heightEdges: !soft/);
  });
});

// Moving edges (any module's): new or moved in the last 500 ms = moving; the canvas's edges at the start are static.
describe("moving edges", () => {
  const { isDynamicEdge, settleEdges } = soft._test;
  const t = 1e6;
  const panel = { id: "any-module.panel", a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, light: 20 };
  beforeAll(() => { settleEdges(); });
  afterAll(() => { plainEdge.b = { x: 100, y: 0 }; });

  test("edges present at the start are static (heightBounds alone doesn't make an edge moving)", () => {
    expect(isDynamicEdge(plainEdge, t)).toBe(false);
    expect(isDynamicEdge(rising, t)).toBe(false);
  });
  test("a new edge is moving", () => {
    expect(isDynamicEdge(panel, t)).toBe(true);
  });
  test("…for a while", () => {
    expect(isDynamicEdge(panel, t + 100)).toBe(true);
  });
  test("an edge that moves stays moving", () => {
    panel.b = { x: 55, y: 0 };
    expect(isDynamicEdge(panel, t + 200)).toBe(true);
    expect(isDynamicEdge(panel, t + 600)).toBe(true);
  });
  test("…and folds back into the static walls once it stays put (500 ms)", () => {
    expect(isDynamicEdge(panel, t + 800)).toBe(false);
  });
  test("a static edge that moves becomes moving", () => {
    plainEdge.b = { x: 110, y: 0 };
    expect(isDynamicEdge(plainEdge, t + 900)).toBe(true);
  });
});

// Lights without soft shadows: Slow Doors' door panels (heightBounds, kept out of Foundry's sweep) cut the
// hard shape, so a moving door shadows them too.
describe("hard shape cut by door panels", () => {
  const Clipper = createRequire(import.meta.url)("clipper-lib");
  test("door panels standing on the floor, in range, not glass, not raised", () => {
    const blockers = soft.heightBlockers([plainEdge, rising, sinkLow, above, full, far, glass], 0, 250, -100, 600).map(e => e.id);
    expect(blockers.sort(), `${blockers}`).toStrictEqual(["sd.full", "sd.sinkLow"]);
  });
  test("the hard shape loses the wedge behind the panel", () => {
    // A square light 1000 px wide round (0, 0); a panel 100 px to its right, 200 px long: a wedge is cut out behind it.
    const sq = [-500, -500, 500, -500, 500, 500, -500, 500];
    const panel = { a: { x: 100, y: -100 }, b: { x: 100, y: 100 } };
    const cut = soft.cutPolygon(sq, 0, 0, [panel], 1000, Clipper);
    const area = p => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return Math.abs(a / 2); };
    const inside = (p, x, y) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const [xi, yi, xj, yj] = [p[i], p[i + 1], p[j], p[j + 1]]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
    expect(Math.abs(area(cut) - (1e6 - (200 + 1000) / 2 * 400)), `area ${area(cut).toFixed(0)}`).toBeLessThan(2e3);
    expect(inside(cut, 300, 0), "behind it lit").toBe(false);
    expect(inside(cut, -300, 0)).toBe(true);
    expect(inside(cut, 50, 0)).toBe(true);
  });
  test("no panels: the shape is left as it is", () => {
    const sq = [-500, -500, 500, -500, 500, 500, -500, 500];
    expect(soft.cutPolygon(sq, 0, 0, [], 1000, Clipper)).toBe(sq);
  });
});

// 0.39: Bulb Size 0 is the smallest bulb, not soft shadows off.
describe("lightConfig", () => {
  const { lightConfig } = soft._test;
  settings.set("softShadows.bulbSize", 0.5); settings.set("softShadows.directionalSize", 1); settings.set("softShadows.shadowStrength", 0.85);
  const src = flags => ({ data: {}, object: { document: { documentName: "AmbientLight", uuid: "x", flags: { penumbra: flags } } } });
  test("Bulb Size 0: the smallest bulb, still soft, sharper than 0.05", () => {
    const zero = lightConfig(src({ shadows: { bulb: 0 } })), small = lightConfig(src({ shadows: { bulb: 0.05 } }));
    expect(zero.on).toBeTruthy();
    expect(zero.size).toBe(soft.MIN_BULB);
    expect(zero.size).toBeGreaterThan(0);
    expect(zero.size, `${zero.size} vs ${small.size}`).toBeLessThan(small.size);
  });
  test("a directional light's angular size 0: the smallest disc", () => {
    const dir0 = lightConfig(src({ directional: { altitude: 45 }, shadows: { size: 0 } }));
    expect(dir0.on).toBeTruthy();
    expect(dir0.size).toBe(soft.MIN_BULB_DEG);
  });
});

// 0.52.8: the token Foundry tests a point of (at its elevation + half its height: 2.5 ft for a 1x1 token) gives its eye:
// its elevation + its height (Wall Profile's eye here); a flying one counts from its own elevation.
test("eye from the token tested at its middle: a 12 ft giant 12, flying 10 ft + 5 = 15, a 2 ft one 2; no token there or out of its span: as given", () => {
  const { eyeAt } = soft._test;
  const tok = (x, y, elevation, h) => ({ document: { x, y, width: 1, height: 1, elevation, testHeight: h } });
  canvas.tokens = { placeables: [tok(0, 0, 0, 12), tok(200, 0, 10, 5), tok(400, 0, 0, 2)] };
  try {
    expect(eyeAt(50, 50, 2.5), "giant").toBe(12);
    expect(eyeAt(250, 50, 12.5), "flyer").toBe(15);
    expect(eyeAt(450, 50, 2.5), "small").toBe(2);
    expect(eyeAt(900, 50, 2.5), "none").toBe(2.5);
    expect(eyeAt(50, 50, 40), "above").toBe(40);
  } finally {
    delete canvas.tokens;
  }
});

// spanCover: one rule for how much of a light's height range a wall covers, to within 1e-6.
describe("spanCover", () => {
  const { spanCover } = soft;
  const c = (bottom, top, floor, z) => spanCover({ bottom, top }, floor, z);
  test("none: bottom at the bulb, to within 1e-6", () => {
    expect(c(10, 20, 0, 10)).toBe("none");
    expect(c(10 - 1e-7, 20, 0, 10)).toBe("none");
    expect(c(10 - 1e-5, 20, 0, 10)).toBe("partial");
  });
  test("none: top at the floor, to within 1e-6", () => {
    expect(c(-5, 0, 0, 10)).toBe("none");
    expect(c(-5, 1e-7, 0, 10)).toBe("none");
    expect(c(-5, 1e-5, 0, 10)).toBe("partial");
  });
  test("none: a wall wholly below the floor", () => {
    expect(c(-Infinity, -2, 0, 10)).toBe("none");
  });
  test("full: floor to bulb, to within 1e-6", () => {
    expect(c(0, 10, 0, 10)).toBe("full");
    expect(c(1e-7, 10 - 1e-7, 0, 10)).toBe("full");
    expect(c(-Infinity, Infinity, 0, 10)).toBe("full");
  });
  test("partial: raised or low by more than 1e-6", () => {
    expect(c(1e-5, 10, 0, 10)).toBe("partial");
    expect(c(0, 10 - 1e-5, 0, 10)).toBe("partial");
  });
  test("z Infinity: full only for a top of Infinity", () => {
    expect(c(0, 1e9, 0, Infinity)).toBe("partial");
    expect(c(0, Infinity, 0, Infinity)).toBe("full");
  });
});

// The Wall Profile adapter: Advanced Vision off, a wall with no scene, an api that throws.
describe("the Wall Profile adapter", async () => {
  const WP = await import("../../scripts/compat/wall-profile.js");
  const api = wallProfile.api, scenes = [], contexts = [];
  const scene = { off: false };
  beforeAll(() => {
    wallProfile.api = { ...api, heightsApply: s => { scenes.push(s); return s?.off !== true; }, getWallBounds: (w, c) => { contexts.push(c); return { bottom: 1, top: 9 }; } };
  });
  afterAll(() => { wallProfile.api = api; });

  test("a wall in a scene: its scene asked, the context passed on, from Wall Profile", () => {
    const b = WP.getWallBounds({ parent: scene }, { level: "L" });
    expect(b.bottom).toBe(1);
    expect(b.top).toBe(9);
    expect(b.from).toBe("wall-profile");
    expect(scenes.at(-1)).toBe(scene);
    expect(contexts.at(-1).level).toBe("L");
  });
  test("a wall with no parent: undefined passed, so Wall Profile falls back to the viewed scene", () => {
    WP.getWallBounds({ id: "loose" });
    expect(scenes.at(-1)).toBeUndefined();
    expect(scenes).toHaveLength(2);
  });
  test("Advanced Vision off: full height", () => {
    scene.off = true;
    const b = WP.getWallBounds({ parent: scene });
    expect(b.bottom).toBe(-Infinity);
    expect(b.top).toBe(Infinity);
    expect(b.from).toBe("full height");
  });
  test("an api that throws: undefined each time, logged once", () => {
    const errors = [], error = console.error;
    console.error = (...a) => errors.push(a);
    try {
      wallProfile.api = { ...api, eye: () => { throw new Error("broken"); } };
      const t = { document: { elevation: 0, width: 1, height: 1 } };
      expect(WP.eyeOf(t)).toBe(null);
      expect(WP.eyeOf(t)).toBe(null);
      expect(errors).toHaveLength(1);
    } finally {
      console.error = error;
    }
  });
});

// A lamp 20 ft up at (0, 0) and a 10 ft wall across y = 100 (x -50 to 50). The floor is shadowed from the wall to y = 200.
describe("inPointShadow: a lamp's short-wall shadow (0.53.3)", () => {
  const wall = { ax: -50, ay: 100, bx: 50, by: 100 };
  const H = { lx: 0, ly: 0, H: 20, floor: 0, walls: [{ ...wall, top: 10, bottom: -Infinity }] };
  const hang = { ...H, walls: [{ ...wall, top: Infinity, bottom: 8 }] };
  test("the floor is shaded to twice the wall's distance", () => {
    expect(soft.inPointShadow(H, 0, 150)).toBe(true);
    expect(soft.inPointShadow(H, 0, 199)).toBe(true);
    expect(soft.inPointShadow(H, 0, 201)).toBe(false);
    expect(soft.inPointShadow(H, 0, 300, 0)).toBe(false);
  });
  test("before the wall and beside it: lit", () => {
    expect(soft.inPointShadow(H, 0, 90)).toBe(false);
    expect(soft.inPointShadow(H, 80, 150)).toBe(false);
  });
  test("at y = 150 the shadow's top is 5 ft: an eye above it is lit", () => {
    expect(soft.inPointShadow(H, 0, 150, 4.9)).toBe(true);
    expect(soft.inPointShadow(H, 0, 150, 5.1)).toBe(false);
  });
  test("under a wall hanging from 8 ft the floor is lit and the shadow starts above", () => {
    expect(soft.inPointShadow(hang, 0, 150)).toBe(false);
    expect(soft.inPointShadow(hang, 0, 150, 6)).toBe(true);
    expect(soft.inPointShadow(hang, 0, 150, 1)).toBe(false);
  });
});
