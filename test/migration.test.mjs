// Node checks for scripts/migration.js: the pure planners, then migrateWorld /
// migrateClient against a small mock world. Run: node test/migration.test.mjs
let fails = 0;
const check = (ok, msg) => { if (!ok) { fails++; console.log("FAIL", msg); } else console.log("ok  ", msg); };

/* ---------- mocks (just enough for migration.js) ---------- */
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

/* ---------- pure planners ---------- */
const m = await import("../scripts/migration.js");
{
  const p = m.planScene({ flags: scenes[0].flags, lights: scenes[0].lights, tokens: scenes[0].tokens });
  check(p.scene?.["flags.penumbra.sun"]?.angle === 200, "planScene: sun flags copied");
  check(p.scene["flags.penumbra.sun"] !== oldSun, "planScene: copies, not references");
  const ids = p.lights.map(u => u._id).sort().join(",");
  check(ids === "l1,l2,l3", `planScene: lights l1, l2, l3 only (got ${ids})`);
  check(p.tokens.length === 1 && p.tokens[0]["flags.penumbra.shadows"].size === 1, "planScene: token shadows copied");
  check(m.planScene({ flags: scenes[1].flags }).scene?.["flags.penumbra.sun"]?.angle === 90, "planScene: pre-0.3.1 sun .config copied");
  check(m.planScene({ flags: {} }).scene === null, "planScene: nothing to do → null");
  check(m.planActor(actors[0])?.["prototypeToken.flags.penumbra.shadows"]?.mode === "off" && m.planActor(actors[1]) === null, "planActor: prototype token shadows");
  const rect = { x: 0, y: 0, width: 1000, height: 600 };
  const d = m.planDirectionalFromSun({ "penumbra-sun": { sun: { enabled: true, angle: 135, mode: "worldtime", dayLength: 12, color: "#ff0000", colorAlpha: 0.3, luminosity: 0.2 } } }, rect, 5, "abc");
  check(d?.light.rotation === 225 && d.light.x === 500 && d.light.y === 300 && d.light._id === "abc", `planDirectionalFromSun: rotation = angle − 270 (sun at 135° → light travelling 315°, rotation 225), scene centre (${JSON.stringify(d?.light && [d.light.rotation, d.light.x, d.light.y])})`);
  const f = d?.light.flags.penumbra.directional;
  check(f?.orbit === "worldtime" && f.dayLength === 12 && f.altitude === 45 && d.light.config.color === "#ff0000" && d.light.config.alpha === 0.3 && d.light.config.luminosity === 0.2, "planDirectionalFromSun: orbit, colour, luminosity carried over; altitude 45");
  check(d.mark["flags.penumbra.sun"].directionalId === "abc" && d.mark["flags.penumbra.sun"].angle === 135, "planDirectionalFromSun: the scene's sun flags kept and marked with the new light");
  check(m.planDirectionalFromSun({ penumbra: { sun: { enabled: false } } }, rect) === null && m.planDirectionalFromSun({ penumbra: { sun: { enabled: true, directionalId: "x" } } }, rect) === null && m.planDirectionalFromSun({}, rect) === null,
    "planDirectionalFromSun: nothing for a disabled sun, one already done, or none");
}

/* ---------- migrateWorld / migrateClient ---------- */
const counts = await m.migrateWorld();
check(counts.scenes === 2 && counts.lights === 3 && counts.tokens === 1 && counts.actors === 1 && counts.directional === 2 && counts.errors === 0,
  `migrateWorld counts ${JSON.stringify(counts)}`);
check(scenes[0].flags.penumbra.sun.angle === 200 && scenes[0].flags["penumbra-sun"].sun === oldSun, "scene: new flags written, old ones left in place");
check(scenes[0].lights[1].flags.penumbra.spot.role === "source" && scenes[0].lights[1].flags.penumbra.spot.targetId === "l3", "spot source migrated with its target link");
check(scenes[0].lights[3].flags.penumbra.shadows.mode === "off", "existing merged-module flags not overwritten");
check(scenes[0].lights[4].flags.penumbra.spot === null, "a light made ordinary (null) stays ordinary");
check(actors[0].prototypeToken.flags.penumbra.shadows.mode === "off", "actor prototype token migrated");
check(settings.get("penumbra.softShadows.lightSize") === 1.5 && settings.get("penumbra.softShadows.defaultOn") === false && !settings.has("penumbra.sun.shadowShape"),
  "world settings copied (JSON parsed); the sun's shadow shape is gone");
{
  const l1 = createdLights.find(l => l.scene === "s1"), l2 = createdLights.find(l => l.scene === "s2");
  check(createdLights.length === 2 && l1?.rotation === 290 && l2?.rotation === 180 && l1.x === 1100 && l1.y === 600 && l1.options?.keepId,
    `suns became directional lights (s1 sun at 200° → rotation 290; s2's old .config at 90° → 180; scene centre) (${JSON.stringify(createdLights.map(l => [l.scene, l.rotation, l.x, l.y]))})`);
  check(scenes[0].flags.penumbra.sun.directionalId === l1?._id && scenes[0].flags.penumbra.sun.angle === 200, "scene's sun flags marked with its directional light");
}
check(!settings.has("penumbra.softShadows.shadowStrength"), "a world setting already set on the merged module is left alone");
check(settings.get("penumbra.migration") === m.MIGRATION_VERSION, "migration version recorded");
check(notes.some(([t, msg]) => t === "info" && msg.includes("PENUMBRA.Migration.Done")), "GM told what was copied");

const before = { ...updated };
const again = await m.migrateWorld();
check(JSON.stringify(updated) === JSON.stringify(before) && again.scenes === 0 && createdLights.length === 2, "second run does nothing");

// A world that ran version 1 (Penumbra 0.1.0) with Directional off: v2 waits, then runs once it's on.
{
  settings.set("penumbra.migration", "1");
  stored["penumbra.directional.enabled"] = false;
  for (const sc of scenes) if (sc.flags.penumbra?.sun) delete sc.flags.penumbra.sun.directionalId;
  const n0 = createdLights.length, u0 = { ...updated };
  const off = await m.migrateWorld();
  check(off.directional === 0 && createdLights.length === n0 && settings.get("penumbra.migration") === "1" && updated.lights === u0.lights,
    "from version 1 with Directional off: step 1 not redone, step 2 waits");
  stored["penumbra.directional.enabled"] = true;
  const on = await m.migrateWorld();
  check(on.directional === 2 && settings.get("penumbra.migration") === "2", "Directional on: suns converted, version 2 recorded");
}

const n = await m.migrateClient();
check(n === 5 && settings.get("penumbra.softShadows.thisClient") === false && settings.get("penumbra.directional.updateStep") === 2 && settings.get("penumbra.spot.debug") === true
  && settings.get("penumbra.volumes.thisClient") === false && settings.get("penumbra.volumes.quality") === "low",
  `client settings copied, Volumetrics' too (${n})`);
check(await m.migrateClient() === 0, "client migration runs once per browser");

// Volumetrics: its own step (whatever the main version), once.
{
  const plan = m.planVolumes({ lights: scenes[0].lights });
  check(plan.length === 1 && plan[0]._id === "l7" && plan[0]["flags.penumbra.volumes"].rays.brightness === 2, `planVolumes: old volume flags copied, new ones kept (${JSON.stringify(plan)})`);
  const v = await m.migrateVolumes();
  const l7 = scenes[0].lights.find(l => l.id === "l7"), l8 = scenes[0].lights.find(l => l.id === "l8");
  check(v.lights === 1 && v.settings === 1 && l7.flags.penumbra.volumes.enabled === true && l8.flags.penumbra.volumes.enabled === false
    && settings.get("penumbra.volumes.daylight") === 0.6 && settings.get("penumbra.migrationVolumes") === "1", `migrateVolumes: flags and world settings (${JSON.stringify(v)})`);
  const again2 = await m.migrateVolumes();
  check(again2.lights === 0 && again2.settings === 0, "migrateVolumes runs once");
}

// Players don't migrate world data.
game.user.isGM = false;
settings.delete("penumbra.migration");
const player = await m.migrateWorld();
check(player.scenes === 0 && !settings.has("penumbra.migration"), "players never write world data");

console.log(fails ? `${fails} FAILED` : "migration checks passed");
process.exit(fails ? 1 : 0);
