import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_presets';

test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    globalThis.e2eBefore = { macros: game.macros.map((m) => m.id), folders: game.folders.map((f) => f.id) };
    const scene = await Scene.create({ name, width: 1500, height: 1000, padding: 0, grid: { size: 100 }, lights: [{ x: 400, y: 500, config: { dim: 4, bright: 2 } }, { x: 900, y: 500, config: { dim: 4, bright: 2 } }] });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    const before = globalThis.e2eBefore;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    if (before) {
      await Macro.deleteDocuments(game.macros.filter((m) => !before.macros.includes(m.id)).map((m) => m.id));
      await Folder.deleteDocuments(game.folders.filter((f) => !before.folders.includes(f.id)).map((f) => f.id));
    }
    delete globalThis.e2eBefore;
  }, SCENE);
});

test("the Disco ball preset turns a gobo, and its example macro is made once and put in each light's Macro slot", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api.presets;
    const disco = api.builtins.find((p) => p.id === 'disco');
    const [first, second] = canvas.scene.lights.contents;
    const made = () => game.macros.filter((m) => !e2eBefore.macros.includes(m.id));
    await api.apply(first, disco);
    const afterFirst = made().map((m) => ({ name: m.name, uuid: m.uuid, folder: m.folder?.name ?? null }));
    await api.apply(second, disco);
    return {
      afterFirst, afterSecond: made().length,
      slots: [first.flags.penumbra.macro, second.flags.penumbra.macro],
      animation: first.config.animation.type, gobo: { image: first.flags.penumbra.gobo.image, spin: first.flags.penumbra.gobo.spin },
      preset: first.flags.penumbra.preset, drawn: !!first.object.lightSource.active
    };
  });

  expect(seen.afterFirst).toEqual([{ name: 'Penumbra: Gobo spin', uuid: expect.any(String), folder: 'Penumbra' }]);
  expect(seen.afterSecond, 'applied again: the same macro').toBe(1);
  expect(seen.slots).toEqual([seen.afterFirst[0].uuid, seen.afterFirst[0].uuid]);
  expect(seen.animation, 'no Foundry animation').toBeNull();
  expect(seen.gobo.image).toBe('dots');
  expect(seen.gobo.spin).toBeGreaterThan(0);
  expect(seen).toMatchObject({ preset: 'Disco ball', drawn: true });
});

test('a world with no presets file has only the built-ins, and nothing is reported', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api.presets;
    return { own: await api.list(), builtins: api.builtins.map((p) => p.name) };
  });

  expect(seen.own).toEqual([]);
  expect(seen.builtins).toEqual(expect.arrayContaining(['Candle', 'Torch', 'Disco ball', 'Lava field']));
});
