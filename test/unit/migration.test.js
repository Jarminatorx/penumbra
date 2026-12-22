// scripts/host/settings/migration.js: the planners, on plain data. The world run is test/e2e/migration.spec.js.
import { beforeAll, describe, expect, test } from "vitest";

const mkDoc = (id, flags) => ({ id, _id: id, flags });
const scene = (id, flags, lights, tokens) => ({ id, name: id, flags, lights, tokens, grid: { distance: 5 }, dimensions: { sceneRect: { x: 100, y: 100, width: 2000, height: 1000 } } });

const oldSun = { enabled: true, mode: "manual", angle: 200 };
const scenes = [
  scene("s1", { "penumbra-sun": { sun: oldSun } },
    [mkDoc("l1", { "penumbra-soft-shadows": { shadows: { mode: "off", size: null, darkness: 0.4 } } }),
     mkDoc("l2", { "penumbra-spot": { spot: { role: "source", targetId: "l3", cone: 44 } } }),
     mkDoc("l3", { "penumbra-spot": { spot: { role: "target" } } }),
     // Already on the merged module: never overwritten.
     mkDoc("l4", { "penumbra-soft-shadows": { shadows: { mode: "on" } }, penumbra: { shadows: { mode: "off" } } }),
     // Made ordinary after merging (null): the old spot flags must not come back.
     mkDoc("l5", { "penumbra-spot": { spot: { role: "source", targetId: "x" } }, penumbra: { spot: null } }),
     mkDoc("l6", {}),
     // Volumetrics (merged later): copied by its own step.
     mkDoc("l7", { "penumbra-volumes": { volume: { enabled: true, rays: { brightness: 2 } } } }),
     mkDoc("l8", { "penumbra-volumes": { volume: { enabled: true } }, penumbra: { volumes: { enabled: false } } })],
    [mkDoc("t1", { "penumbra-soft-shadows": { shadows: { mode: "on", size: 1 } } }), mkDoc("t2", {})]),
  // Pre-0.3.1 sun flag location.
  scene("s2", { "penumbra-sun": { config: { enabled: true, angle: 90 } } }, [], []),
  scene("s3", {}, [], [])
];
const actors = [
  { id: "a1", name: "a1", prototypeToken: { flags: { "penumbra-soft-shadows": { shadows: { mode: "off" } } } } },
  { id: "a2", name: "a2", prototypeToken: { flags: {} } }
];

let m;
beforeAll(async () => { m = await import("../../scripts/host/settings/migration.js"); });

describe("pure planners", () => {
  const rect = { x: 0, y: 0, width: 1000, height: 600 };
  let p, d;
  beforeAll(() => {
    p = m.planScene({ flags: scenes[0].flags, lights: scenes[0].lights, tokens: scenes[0].tokens });
    d = m.planDirectionalFromSun({ "penumbra-sun": { sun: { enabled: true, angle: 135, mode: "worldtime", dayLength: 12, color: "#ff0000", colorAlpha: 0.3, luminosity: 0.2 } } }, rect, 5, "abc");
  });

  test("planScene: sun flags copied", () => {
    expect(p.scene["flags.penumbra.sun"].angle).toBe(200);
  });

  test("planScene: copies, not references", () => {
    expect(p.scene["flags.penumbra.sun"]).not.toBe(oldSun);
  });

  test("planScene: lights l1, l2, l3 only", () => {
    expect(p.lights.map(u => u._id).sort().join(",")).toBe("l1,l2,l3");
  });

  test("planScene: token shadows copied", () => {
    expect(p.tokens).toHaveLength(1);
    expect(p.tokens[0]["flags.penumbra.shadows"].size).toBe(1);
  });

  test("planScene: pre-0.3.1 sun .config copied", () => {
    expect(m.planScene({ flags: scenes[1].flags }).scene["flags.penumbra.sun"].angle).toBe(90);
  });

  test("planScene: nothing to do → null", () => {
    expect(m.planScene({ flags: {} }).scene).toBeNull();
  });

  test("planActor: prototype token shadows", () => {
    expect(m.planActor(actors[0])["prototypeToken.flags.penumbra.shadows"].mode).toBe("off");
    expect(m.planActor(actors[1])).toBeNull();
  });

  test("planDirectionalFromSun: rotation = angle − 270 (sun at 135° → light travelling 315°, rotation 225), scene centre", () => {
    expect(d.light.rotation).toBe(225);
    expect(d.light.x).toBe(500);
    expect(d.light.y).toBe(300);
    expect(d.light._id).toBe("abc");
  });

  test("planDirectionalFromSun: orbit, colour, luminosity carried over; altitude 45", () => {
    const f = d.light.flags.penumbra.directional;
    expect(f.orbit).toBe("worldtime");
    expect(f.dayLength).toBe(12);
    expect(f.altitude).toBe(45);
    expect(d.light.config.color).toBe("#ff0000");
    expect(d.light.config.alpha).toBe(0.3);
    expect(d.light.config.luminosity).toBe(0.2);
  });

  test("planDirectionalFromSun: the scene's sun flags kept and marked with the new light", () => {
    expect(d.mark["flags.penumbra.sun"].directionalId).toBe("abc");
    expect(d.mark["flags.penumbra.sun"].angle).toBe(135);
  });

  test("planDirectionalFromSun: nothing for a disabled sun, one already done, or none", () => {
    expect(m.planDirectionalFromSun({ penumbra: { sun: { enabled: false } } }, rect), "disabled").toBeNull();
    expect(m.planDirectionalFromSun({ penumbra: { sun: { enabled: true, directionalId: "x" } } }, rect), "already done").toBeNull();
    expect(m.planDirectionalFromSun({}, rect), "none").toBeNull();
  });

  test("planVolumes: old volume flags copied, new ones kept", () => {
    const plan = m.planVolumes({ lights: scenes[0].lights });
    expect(plan).toHaveLength(1);
    expect(plan[0]._id).toBe("l7");
    expect(plan[0]["flags.penumbra.volumes"].rays.brightness).toBe(2);
  });
});
