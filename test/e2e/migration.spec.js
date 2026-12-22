import { test, expect } from 'foundry-test';

const SUN_SCENE = '__e2e_penumbra_migration';
const OLD_SUN_SCENE = '__e2e_penumbra_migration_old';
const ACTOR = '__e2e_penumbra_migration';
const LEGACY_SETTINGS = { 'penumbra-soft-shadows.lightSize': '1.5', 'penumbra-soft-shadows.shadowStrength': '0.3', 'penumbra-sun.shadowShape': '"point"' };

// Flags as the standalone modules wrote them, planted in a scene of the real world.
async function plant(gmPage) {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([sunScene, oldSunScene, actorName, legacy]) => {
    const world = game.settings.storage.get('world');
    const stored = (key) => world.getSetting(key) ?? null;
    globalThis.e2eBefore = {
      migration: game.settings.get('penumbra', 'migration'), migrationVolumes: game.settings.get('penumbra', 'migrationVolumes'),
      lightSize: stored('penumbra.softShadows.lightSize')?.value ?? null, strength: game.settings.get('penumbra', 'softShadows.shadowStrength')
    };
    await stored('penumbra.softShadows.lightSize')?.delete();
    await game.settings.set('penumbra', 'softShadows.shadowStrength', 0.9);
    for (const [key, value] of Object.entries(legacy)) await Setting.create({ key, value });
    const light = (name, flags) => ({ x: 400, y: 400, config: { dim: 4, bright: 2 }, flags: { e2e: { name }, ...flags } });
    const viewed = await Scene.create({
      name: sunScene, width: 2200, height: 1200, padding: 0, grid: { size: 100 },
      flags: { 'penumbra-sun': { sun: { enabled: true, mode: 'manual', angle: 200 } } },
      lights: [
        light('soft', { 'penumbra-soft-shadows': { shadows: { mode: 'off', size: null, darkness: 0.4 } } }),
        light('merged', { 'penumbra-soft-shadows': { shadows: { mode: 'on' } }, penumbra: { shadows: { mode: 'off' } } }),
        light('ordinary', { 'penumbra-spot': { spot: { role: 'source', targetId: 'x' } }, penumbra: { spot: null } }),
        light('plain', {}),
        light('air', { 'penumbra-volumes': { volume: { enabled: true, rays: { brightness: 2 } } } }),
        light('airMerged', { 'penumbra-volumes': { volume: { enabled: true } }, penumbra: { volumes: { enabled: false } } })
      ],
      tokens: [{ name: 'old', x: 300, y: 300, flags: { 'penumbra-soft-shadows': { shadows: { mode: 'on', size: 1 } } } }, { name: 'plain', x: 500, y: 300 }]
    });
    await Scene.create({ name: oldSunScene, width: 1000, height: 1000, padding: 0, flags: { 'penumbra-sun': { config: { enabled: true, angle: 90 } } } });
    await Actor.create({ name: actorName, type: game.documentTypes.Actor.find((t) => t !== 'base'), prototypeToken: { flags: { 'penumbra-soft-shadows': { shadows: { mode: 'off' } } } } });
    const migration = await import('/modules/penumbra/scripts/host/settings/migration.js');
    const scene = () => game.scenes.getName(sunScene);
    await viewed.view();
    globalThis.e2e = { migration, scene, old: () => game.scenes.getName(oldSunScene), light: (name) => scene().lights.find((l) => l.flags.e2e?.name === name) };
  }, [SUN_SCENE, OLD_SUN_SCENE, ACTOR, LEGACY_SETTINGS]);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name, SUN_SCENE);
}

test.beforeEach(async ({ gmPage }) => { await plant(gmPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async ([names, actorName, legacy]) => {
    const world = game.settings.storage.get('world'), before = globalThis.e2eBefore;
    await Scene.deleteDocuments(game.scenes.filter((s) => names.includes(s.name)).map((s) => s.id));
    await Actor.deleteDocuments(game.actors.filter((a) => a.name === actorName).map((a) => a.id));
    for (const key of Object.keys(legacy)) await world.getSetting(key)?.delete();
    if (before) {
      await world.getSetting('penumbra.softShadows.lightSize')?.delete();
      if (before.lightSize !== null) await game.settings.set('penumbra', 'softShadows.lightSize', JSON.parse(before.lightSize));
      await game.settings.set('penumbra', 'softShadows.shadowStrength', before.strength);
      await game.settings.set('penumbra', 'migration', before.migration);
      await game.settings.set('penumbra', 'migrationVolumes', before.migrationVolumes);
    }
    delete globalThis.e2e; delete globalThis.e2eBefore;
  }, [[SUN_SCENE, OLD_SUN_SCENE], ACTOR, LEGACY_SETTINGS]);
});

test("a world from the standalone modules is copied over: flags, settings, and each sun as a directional light", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async (actorName) => {
    const lights = await import('/modules/penumbra/scripts/host/scene/lights.js');
    const before = e2e.scene().lights.size;
    const counts = await e2e.migration.migrateWorld({ force: true });
    const scene = e2e.scene(), old = e2e.old();
    const sun = scene.lights.get(scene.flags.penumbra.sun.directionalId), oldSun = old.lights.contents[0];
    const out = {
      counts,
      scene: { copied: scene.flags.penumbra.sun.angle, kept: scene.flags['penumbra-sun'].sun.angle },
      soft: { now: e2e.light('soft').flags.penumbra.shadows, kept: e2e.light('soft').flags['penumbra-soft-shadows'].shadows.mode },
      merged: e2e.light('merged').flags.penumbra.shadows.mode,
      ordinary: e2e.light('ordinary').flags.penumbra.spot,
      plain: e2e.light('plain').flags.penumbra ?? null,
      token: scene.tokens.getName('old').flags.penumbra.shadows,
      actor: game.actors.getName(actorName).prototypeToken.flags.penumbra.shadows.mode,
      created: scene.lights.size - before,
      sun: { rotation: sun.rotation, at: [sun.x, sun.y], type: lights.lightType(sun) },
      oldSun: { rotation: oldSun.rotation, at: [oldSun.x, oldSun.y], marked: old.flags.penumbra.sun.directionalId === oldSun.id },
      settings: { lightSize: game.settings.get('penumbra', 'softShadows.lightSize'), strength: game.settings.get('penumbra', 'softShadows.shadowStrength'), version: game.settings.get('penumbra', 'migration') },
      told: [...document.querySelectorAll('#notifications li')].some((li) => /copied|migrat/i.test(li.textContent))
    };
    await game.settings.set('penumbra', 'migration', '');
    out.again = await e2e.migration.migrateWorld({ force: true });
    out.lightsAfter = e2e.scene().lights.size - before;
    return out;
  }, ACTOR);

  expect(seen.counts).toMatchObject({ scenes: 2, lights: 1, tokens: 1, actors: 1, settings: 1, directional: 2, errors: 0 });
  expect(seen.scene, 'new flags written, old ones left in place').toEqual({ copied: 200, kept: 200 });
  expect(seen.soft).toEqual({ now: { mode: 'off', size: null, darkness: 0.4 }, kept: 'off' });
  expect(seen.merged, "flags already on the merged module stand").toBe('off');
  expect(seen.ordinary, 'a light made ordinary stays ordinary').toBeNull();
  expect(seen.plain).toBeNull();
  expect(seen.token).toEqual({ mode: 'on', size: 1 });
  expect(seen.actor).toBe('off');
  expect(seen.created).toBe(1);
  expect(seen.sun, 'a sun at 200° travels at 290°, from the middle of the scene').toEqual({ rotation: 290, at: [1100, 600], type: 'directional' });
  expect(seen.oldSun, "the earliest sun flags, at 90°").toEqual({ rotation: 180, at: [500, 500], marked: true });
  expect(seen.settings).toEqual({ lightSize: 1.5, strength: 0.9, version: '2' });
  expect(seen.again, 'a second run finds nothing').toMatchObject({ scenes: 0, lights: 0, tokens: 0, actors: 0, settings: 0, directional: 0, errors: 0 });
  expect(seen.lightsAfter).toBe(1);
});

test("Volumetrics' old flags are copied by its own step, which runs once", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const first = await e2e.migration.migrateVolumes({ force: true });
    const out = { first, air: e2e.light('air').flags.penumbra.volumes, airMerged: e2e.light('airMerged').flags.penumbra.volumes.enabled, record: game.settings.get('penumbra', 'migrationVolumes') };
    out.again = await e2e.migration.migrateVolumes();
    return out;
  });

  expect(seen.first).toMatchObject({ lights: 1, errors: 0 });
  expect(seen.air).toMatchObject({ enabled: true, rays: { brightness: 2 } });
  expect(seen.airMerged, 'flags already on the merged module stand').toBe(false);
  expect(seen.record).toBe('1');
  expect(seen.again).toEqual({ lights: 0, settings: 0, errors: 0 });
});

test("a player's browser copies its own settings once and never writes world data", async ({ gmPage, playerPage }) => {
  await playerPage.waitForFunction(() => globalThis.game?.ready);
  const player = await playerPage.evaluate(async () => {
    const migration = await import('/modules/penumbra/scripts/host/settings/migration.js');
    return { world: await migration.migrateWorld({ force: true }), volumes: await migration.migrateVolumes({ force: true }), client: await migration.migrateClient(), marker: localStorage.getItem('penumbra.clientMigration') };
  });
  const untouched = await gmPage.evaluate(() => ({ soft: e2e.light('soft').flags.penumbra ?? null, lights: e2e.scene().lights.size }));

  expect(player.world).toEqual({ scenes: 0, lights: 0, tokens: 0, actors: 0, settings: 0, errors: 0 });
  expect(player.volumes).toEqual({ lights: 0, settings: 0, errors: 0 });
  expect(player.client, 'already copied when the page loaded').toBe(0);
  expect(player.marker).toBe('2+volumes');
  expect(untouched).toEqual({ soft: null, lights: 6 });
});
