// One scene for every wall collector: a lamp at (500, 500), 10 ft up over a floor at 0, and one edge of each type
// the collectors tell apart. Every edge has its own coordinates, so a segment names the edge it came from.
import { modulesWith, wallProfileStub } from "./wall-profile-stub.js";

export const wallProfile = wallProfileStub();
export const modules = modulesWith(wallProfile);

export const LAMP = { x: 500, y: 500, z: 10, floor: 0, range: 450 };

const LEFT = 1, RIGHT = 2;
// Foundry's Edge#orientPoint: the side of a→b a point lies on.
function orientPoint(point) {
  const o = (this.a.y - point.y) * (this.b.x - point.x) - (this.a.x - point.x) * (this.b.y - point.y);
  return o === 0 ? 0 : o < 0 ? LEFT : RIGHT;
}

const wallDoc = (id, extra = {}) => ({ id, door: 0, ds: 0, flags: {}, c: [], ...extra });
const edgeAt = (id, [ax, ay, bx, by], extra = {}) => ({ id, type: "wall", a: { x: ax, y: ay }, b: { x: bx, y: by }, light: 20, sight: 20, move: 20, orientPoint, ...extra });

export const docs = new Map();
const edges = [];
function wall(name, coords, docExtra = {}, edgeExtra = {}) {
  const doc = wallDoc(name, { c: coords, ...docExtra });
  docs.set(name, doc);
  edges.push(edgeAt(`wall.${name}`, coords, { object: { document: doc }, ...edgeExtra }));
}
function registered(id, coords, entry, edgeExtra = {}) {
  wallProfile.registered.set(id, entry);
  edges.push(edgeAt(id, coords, { move: 0, ...edgeExtra }));
}
const row = y => [300, y, 700, y];

// A wall's own edge (edgeRole null). The lamp stands on the LEFT of each row.
wall("plain", row(460));
wall("low", row(450), { testBounds: { bottom: 0, top: 4 } });
wall("hang", row(440), { testBounds: { bottom: 6, top: Infinity } });
wall("over", row(430), { testBounds: { bottom: 12, top: 20 } });
wall("limited", row(420), {}, { light: 10 });
wall("window", row(410), {}, { light: 0, sight: 0 });
wall("proximity", row(400), {}, { light: 30 });
wall("distance", row(390), {}, { light: 40 });
wall("passes", row(380), {}, { direction: LEFT });
wall("blocks", row(370), {}, { direction: RIGHT });
wall("doorShut", row(360), { door: 1, ds: 0 });
// v14 keeps an open door's edge with its senses; its sweeps skip it.
wall("doorOpen", [300, 280, 400, 280], { door: 1, ds: 1 });
wall("inline", [500, 0, 500, 100]);
wall("far", row(-2000));

// Edges another module registered with Wall Profile, in the open door's doorway.
registered("sd.panel", [300, 280, 300, 200], { role: "light", bottom: 0, top: Infinity });
registered("sd.sink", [400, 280, 400, 200], { role: "light", bottom: 0, top: 4 });
registered("sd.rise", [300, 280, 340, 210], { role: "light", bottom: 4, top: Infinity });
registered("sd.glass", [400, 280, 360, 210], { role: "light", bottom: 0, top: Infinity }, { light: 0, lightFilter: { color: "#80c0ff", transmission: 1, diffusion: 0 } });
registered("sd.piece", [300, 280, 350, 280], { role: "piece", bottom: 0, top: 8 });
registered("sd.lintel", [350, 280, 400, 280], { role: "lintel", bottom: 8, top: Infinity });
// role "other": its owner handles it whole, and it has its wall's bounds.
docs.set("tall", wallDoc("tall", { c: row(350), testBounds: { bottom: 0, top: 12 } }));
registered("ot.other", row(350), { role: "other", bottom: 0, top: 3 }, { object: { document: docs.get("tall") } });

// Edges no wall and no module claims.
edges.push(edgeAt("mod.loose", row(340), { move: 0 }));
edges.push(edgeAt("dark.source", row(330), { type: "darkness", move: 0 }));
edges.push(edgeAt("innerBounds.top", row(320), { type: "innerBounds" }));
edges.push(edgeAt("outerBounds.top", row(310), { type: "outerBounds" }));

export const levelEdges = new Map(edges.map(e => [e.id, e]));

// A second level, in view while the lamp stands on the first.
wall("viewed", row(470));
export const viewedEdges = new Map([edges.pop()].map(e => [e.id, e]));
export const edge = id => levelEdges.get(id);

// What Foundry's sweep keeps for the lamp: the walls that stop it at its height, and the bounds.
export const SWEEP = ["wall.plain", "wall.low", "wall.limited", "wall.proximity", "wall.blocks", "wall.doorShut", "sd.piece", "sd.lintel", "ot.other", "mod.loose", "dark.source", "innerBounds.top", "outerBounds.top"];
export const sweepEdges = () => new Set(SWEEP.map(edge));

const coordKey = (ax, ay, bx, by) => `${ax},${ay},${bx},${by}`;
const byCoords = new Map([...edges, ...viewedEdges.values()].map(e => [coordKey(e.a.x, e.a.y, e.b.x, e.b.y), e.id]));
/** The edge a segment came from. A doorway read from a door's Wall document has its door's coordinates, so its door's id. */
export const idOf = s => byCoords.get(coordKey(s.ax, s.ay, s.bx, s.by)) ?? `unknown ${coordKey(s.ax, s.ay, s.bx, s.by)}`;
export const idsOf = segments => segments.map(idOf).sort();

export const sceneCanvas = (viewed = levelEdges) => ({
  dimensions: { size: 100, distance: 5, sceneRect: { x: 0, y: 0, width: 1000, height: 1000, right: 1000, bottom: 1000 } },
  edges: viewed,
  walls: { get: id => (docs.has(id) ? { document: docs.get(id) } : null) },
  scene: { id: "scene", walls: Object.assign([...docs.values()], { get: id => docs.get(id) ?? null }) }
});
