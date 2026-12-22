// scripts/host/settings/migration.js: the pure planners, then migrateWorld / migrateClient against a small mock world.
import { beforeAll, describe, expect, test } from "vitest";

// Mocks: just enough for migration.js.
const store = new Map();   // localStorage
globalThis.localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
const settings = new Map();  // full key -> value (registered settings of the merged module)
const worldDocs = new Map(); // full key -> Setting-like document (raw JSON value)
const notes = [];
globalThis.ui = { notifications: { info: m => notes.push(["info", m]), warn: m => notes.push(["warn", m]) } };

function setPath(obj, path, v) {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) o = (o[k] ??= {});
  o[keys.at(-1)] = v;
}
const mkDoc = (id, flags) => ({ id, _id: id, flags });
const updated = { scenes: 0, lights: 0, tokens: 0, actors: 0 };
const createdLights = [];
function mkScene(id, flags, lights, tokens) {
  const s = { id, name: id, flags, lights, tokens, grid: { distance: 5 }, dimensions: { sceneRect: { x: 100, y: 100, width: 2000, height: 1000 } } };
  s.createEmbeddedDocuments = async (type, docs, options) => { for (const d of docs) createdLights.push({ scene: id, type, options, ...d }); return docs; };
  s.update = async u => { updated.scenes++; for (const [p, v] of Object.entries(u)) setPath(s, p, v); };
  s.updateEmbeddedDocuments = async (type, ups) => {
    const coll = type === "AmbientLight" ? lights : tokens;
    for (const u of ups) {
      const d = coll.find(x => x.id === u._id);
      for (const [p, v] of Object.entries(u)) if (p !== "_id") setPath(d, p, v);
      updated[type === "AmbientLight" ? "lights" : "tokens"]++;
    }
  };
  return s;
}

const oldSun = { enabled: true, mode: "manual", angle: 200 };
const scenes = [
  mkScene("s1", { "penumbra-sun": { sun: oldSun } },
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
  mkScene("s2", { "penumbra-sun": { config: { enabled: true, angle: 90 } } }, [], []),
  mkScene("s3", {}, [], [])
];
const actors = [
  { id: "a1", name: "a1", prototypeToken: { flags: { "penumbra-soft-shadows": { shadows: { mode: "off" } } } } },
  { id: "a2", name: "a2", prototypeToken: { flags: {} } }
];
for (const a of actors) a.update = async u => { updated.actors++; for (const [p, v] of Object.entries(u)) setPath(a, p, v); };

globalThis.foundry = { utils: { randomID: () => `new${createdLights.length + 1}` } };
const stored = { "penumbra.directional.enabled": true };
globalThis.game = {
  user: { isGM: true, id: "gm" },
  users: { activeGM: { isSelf: true } },
  scenes, actors,
  i18n: { format: (k, d) => `${k} ${JSON.stringify(d)}` },
  settings: {
    get: (m, k) => settings.get(`${m}.${k}`) ?? stored[`${m}.${k}`] ?? "",
    set: async (m, k, v) => { settings.set(`${m}.${k}`, v); },
    storage: { get: scope => (scope === "world" ? { getSetting: key => worldDocs.get(key) } : null) }
  }
};
// Old world settings as stored by Foundry (JSON strings).
worldDocs.set("penumbra-soft-shadows.lightSize", { key: "penumbra-soft-shadows.lightSize", value: "1.5" });
worldDocs.set("penumbra-soft-shadows.defaultOn", { key: "penumbra-soft-shadows.defaultOn", value: "false" });
worldDocs.set("penumbra-sun.shadowShape", { key: "penumbra-sun.shadowShape", value: "\"point\"" });
// Already set on the merged module: kept.
worldDocs.set("penumbra-soft-shadows.shadowStrength", { key: "penumbra-soft-shadows.shadowStrength", value: "0.3" });
worldDocs.set("penumbra.softShadows.shadowStrength", { key: "penumbra.softShadows.shadowStrength", value: "0.9" });
// Old client settings in localStorage.
store.set("penumbra-soft-shadows.enabled", "false");
store.set("penumbra-sun.updateStep", "2");
store.set("penumbra-spot.debug", "true");
store.set("penumbra-volumes.enabled", "false");
store.set("penumbra-volumes.quality", "\"low\"");
worldDocs.set("penumbra-volumes.daylight", { key: "penumbra-volumes.daylight", value: "0.6" });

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
});

describe("migrateWorld / migrateClient", () => {
  let counts, before, l1, l2;
  beforeAll(async () => {
    counts = await m.migrateWorld();
    before = { ...updated };
    l1 = createdLights.find(l => l.scene === "s1");
    l2 = createdLights.find(l => l.scene === "s2");
  });

  test("migrateWorld counts", () => {
    expect(counts).toMatchObject({ scenes: 2, lights: 3, tokens: 1, actors: 1, directional: 2, errors: 0 });
  });

  test("scene: new flags written, old ones left in place", () => {
    expect(scenes[0].flags.penumbra.sun.angle).toBe(200);
    expect(scenes[0].flags["penumbra-sun"].sun).toBe(oldSun);
  });

  test("spot source migrated with its target link", () => {
    expect(scenes[0].lights[1].flags.penumbra.spot.role).toBe("source");
    expect(scenes[0].lights[1].flags.penumbra.spot.targetId).toBe("l3");
  });

  test("existing merged-module flags not overwritten", () => {
    expect(scenes[0].lights[3].flags.penumbra.shadows.mode).toBe("off");
  });

  test("a light made ordinary (null) stays ordinary", () => {
    expect(scenes[0].lights[4].flags.penumbra.spot).toBeNull();
  });

  test("actor prototype token migrated", () => {
    expect(actors[0].prototypeToken.flags.penumbra.shadows.mode).toBe("off");
  });

  test("world settings copied (JSON parsed); the sun's shadow shape is gone", () => {
    expect(settings.get("penumbra.softShadows.lightSize")).toBe(1.5);
    expect(settings.has("penumbra.softShadows.defaultOn")).toBe(false);
    expect(settings.has("penumbra.sun.shadowShape")).toBe(false);
  });

  test("suns became directional lights (s1 sun at 200° → rotation 290; s2's old .config at 90° → 180; scene centre)", () => {
    expect(createdLights).toHaveLength(2);
    expect(l1.rotation).toBe(290);
    expect(l2.rotation).toBe(180);
    expect(l1.x).toBe(1100);
    expect(l1.y).toBe(600);
    expect(l1.options.keepId).toBeTruthy();
  });

  test("scene's sun flags marked with its directional light", () => {
    expect(scenes[0].flags.penumbra.sun.directionalId).toBe(l1._id);
    expect(scenes[0].flags.penumbra.sun.angle).toBe(200);
  });

  test("a world setting already set on the merged module is left alone", () => {
    expect(settings.has("penumbra.softShadows.shadowStrength")).toBe(false);
  });

  test("migration version recorded", () => {
    expect(settings.get("penumbra.migration")).toBe(m.MIGRATION_VERSION);
  });

  test("GM told what was copied", () => {
    expect(notes.some(([t, msg]) => t === "info" && msg.includes("PENUMBRA.Migration.Done"))).toBe(true);
  });

  test("second run does nothing", async () => {
    const again = await m.migrateWorld();
    expect(updated).toEqual(before);
    expect(again.scenes).toBe(0);
    expect(createdLights).toHaveLength(2);
  });

  // A world that ran version 1 (Penumbra 0.1.0) with Directional off: v2 waits, then runs once it's on.
  test("from version 1 with Directional off: step 1 not redone, step 2 waits", async () => {
    settings.set("penumbra.migration", "1");
    stored["penumbra.directional.enabled"] = false;
    for (const sc of scenes) if (sc.flags.penumbra?.sun) delete sc.flags.penumbra.sun.directionalId;
    const n0 = createdLights.length, u0 = { ...updated };
    const off = await m.migrateWorld();
    expect(off.directional).toBe(0);
    expect(createdLights).toHaveLength(n0);
    expect(settings.get("penumbra.migration")).toBe("1");
    expect(updated.lights).toBe(u0.lights);
  });

  test("Directional on: suns converted, version 2 recorded", async () => {
    stored["penumbra.directional.enabled"] = true;
    const on = await m.migrateWorld();
    expect(on.directional).toBe(2);
    expect(settings.get("penumbra.migration")).toBe("2");
  });

  test("client settings copied, Volumetrics' too", async () => {
    const n = await m.migrateClient();
    expect(n).toBe(2);
    expect(settings.get("penumbra.softShadows.thisClient")).toBe(false);
    expect(settings.has("penumbra.directional.updateStep")).toBe(false);
    expect(settings.has("penumbra.spot.debug")).toBe(false);
    expect(settings.get("penumbra.volumes.thisClient")).toBe(false);
    expect(settings.has("penumbra.volumes.quality")).toBe(false);
  });

  test("client migration runs once per browser", async () => {
    expect(await m.migrateClient()).toBe(0);
  });

  // Volumetrics: its own step (whatever the main version), once.
  test("planVolumes: old volume flags copied, new ones kept", () => {
    const plan = m.planVolumes({ lights: scenes[0].lights });
    expect(plan).toHaveLength(1);
    expect(plan[0]._id).toBe("l7");
    expect(plan[0]["flags.penumbra.volumes"].rays.brightness).toBe(2);
  });

  test("migrateVolumes: flags and world settings", async () => {
    const v = await m.migrateVolumes();
    const l7 = scenes[0].lights.find(l => l.id === "l7"), l8 = scenes[0].lights.find(l => l.id === "l8");
    expect(v.lights).toBe(1);
    expect(v.settings).toBe(1);
    expect(l7.flags.penumbra.volumes.enabled).toBe(true);
    expect(l8.flags.penumbra.volumes.enabled).toBe(false);
    expect(settings.get("penumbra.volumes.daylight")).toBe(0.6);
    expect(settings.get("penumbra.migrationVolumes")).toBe("1");
  });

  test("migrateVolumes runs once", async () => {
    const again = await m.migrateVolumes();
    expect(again.lights).toBe(0);
    expect(again.settings).toBe(0);
  });

  // Players don't migrate world data.
  test("players never write world data", async () => {
    game.user.isGM = false;
    settings.delete("penumbra.migration");
    const player = await m.migrateWorld();
    expect(player.scenes).toBe(0);
    expect(settings.has("penumbra.migration")).toBe(false);
  });
});
