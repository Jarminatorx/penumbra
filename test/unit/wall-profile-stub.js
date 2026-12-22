// Wall Profile for the unit tests: an active module whose api follows Wall Profile 0.8.0's rules on plain test data.
//   a wall's bounds: its document's testBounds, with defaultHeight on a wall with no top; full height in a scene that is `off`
//   a token's eye: its elevation plus testHeight, else 5 ft for each square of its size
//   a level's floor: elevation.base, else elevation.bottom, else 0
//   an edge's role and bounds: what `registered` holds for its id, else its heightBounds marker
const FULL = { bottom: -Infinity, top: Infinity };
const limit = (v, none) => (Number.isFinite(v) ? v : none);
const docOf = o => o?.document ?? o;

export function wallProfileStub() {
  const stub = { active: true, defaultHeight: 0, registered: new Map(), providers: new Map() };
  const floorAt = context => {
    const e = context?.level?.elevation;
    return limit(Number(e?.base ?? e?.bottom), 0);
  };
  const getWallBounds = (wall, context) => {
    const b = { ...FULL, ...docOf(wall).testBounds };
    if (!Number.isFinite(b.top) && stub.defaultHeight > 0) b.top = limit(b.bottom, floorAt(context)) + stub.defaultHeight;
    return b;
  };
  const own = edge => stub.registered.get(edge.id) ?? edge.heightBounds ?? null;
  stub.api = {
    getWallBounds,
    sweepBounds: (wall, context) => (docOf(wall).parent?.off ? { ...FULL } : getWallBounds(wall, context)),
    edgeRole: edge => stub.registered.get(edge.id)?.role ?? (edge.heightBounds ? "light" : null),
    edgeBounds: edge => ({ bottom: limit(own(edge)?.bottom, -Infinity), top: limit(own(edge)?.top, Infinity) }),
    eye: token => { const d = docOf(token); return (Number(d.elevation) || 0) + (d.testHeight ?? 5 * Math.max(d.width ?? 1, d.height ?? 1)); },
    floorAt,
    registerProvider: (moduleId, answers) => { stub.providers.set(moduleId, answers); }
  };
  return stub;
}

export const modulesWith = stub => ({ get: id => (id === "wall-profile" ? stub : undefined) });
