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
function mkScene(id, flags, lights, tokens) {
  const s = { id, name: id, flags, lights, tokens };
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
     mkDoc("l6", {})],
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

globalThis.game = {
  user: { isGM: true, id: "gm" },
  users: { activeGM: { isSelf: true } },
  scenes, actors,
  i18n: { format: (k, d) => `${k} ${JSON.stringify(d)}` },
  settings: {
    get: (m, k) => settings.get(`${m}.${k}`) ?? "",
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
}

/* ---------- migrateWorld / migrateClient ---------- */
const counts = await m.migrateWorld();
check(counts.scenes === 2 && counts.lights === 3 && counts.tokens === 1 && counts.actors === 1 && counts.errors === 0,
  `migrateWorld counts ${JSON.stringify(counts)}`);
check(scenes[0].flags.penumbra.sun.angle === 200 && scenes[0].flags["penumbra-sun"].sun === oldSun, "scene: new flags written, old ones left in place");
check(scenes[0].lights[1].flags.penumbra.spot.role === "source" && scenes[0].lights[1].flags.penumbra.spot.targetId === "l3", "spot source migrated with its target link");
check(scenes[0].lights[3].flags.penumbra.shadows.mode === "off", "existing merged-module flags not overwritten");
check(scenes[0].lights[4].flags.penumbra.spot === null, "a light made ordinary (null) stays ordinary");
check(actors[0].prototypeToken.flags.penumbra.shadows.mode === "off", "actor prototype token migrated");
check(settings.get("penumbra.softShadows.lightSize") === 1.5 && settings.get("penumbra.softShadows.defaultOn") === false && settings.get("penumbra.sun.shadowShape") === "point",
  "world settings copied (JSON parsed)");
check(!settings.has("penumbra.softShadows.shadowStrength"), "a world setting already set on the merged module is left alone");
check(settings.get("penumbra.migration") === m.MIGRATION_VERSION, "migration version recorded");
check(notes.some(([t, msg]) => t === "info" && msg.includes("PENUMBRA.Migration.Done")), "GM told what was copied");

const before = { ...updated };
const again = await m.migrateWorld();
check(JSON.stringify(updated) === JSON.stringify(before) && again.scenes === 0, "second run does nothing");

const n = await m.migrateClient();
check(n === 3 && settings.get("penumbra.softShadows.thisClient") === false && settings.get("penumbra.sun.updateStep") === 2 && settings.get("penumbra.spot.debug") === true,
  `client settings copied (${n})`);
check(await m.migrateClient() === 0, "client migration runs once per browser");

// Players don't migrate world data.
game.user.isGM = false;
settings.delete("penumbra.migration");
const player = await m.migrateWorld();
check(player.scenes === 0 && !settings.has("penumbra.migration"), "players never write world data");

console.log(fails ? `${fails} FAILED` : "migration checks passed");
process.exit(fails ? 1 : 0);
