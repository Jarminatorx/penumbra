import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_presets';
// An import writes the GM's presets here; the folder goes after each test, so the world keeps no presets file.
const PRESETS_DIR = join(process.cwd(), 'test', 'foundry-data', 'Data', 'penumbra-presets');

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
  rmSync(PRESETS_DIR, { recursive: true, force: true });
  await gmPage.evaluate(async (name) => {
    await game.modules.get('penumbra').api.presets.list();
    for (const app of foundry.applications.instances.values()) if (app.document?.documentName === 'AmbientLight') await app.close();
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

test("an imported file's count is the presets it stores, and one with a built-in's name is left out and said so", async ({ gmPage }) => {
  const file = {
    version: 1,
    presets: [
      { name: 'E2E lantern', config: { dim: 3, bright: 1 } },
      { name: 'E2E brazier', config: { dim: 5, bright: 2 } },
      { name: 'Candle', config: { dim: 9, bright: 9 } },
      { name: 'E2E no look' }
    ]
  };
  await gmPage.evaluate(() => canvas.scene.lights.contents[0].sheet.render(true));
  const button = gmPage.locator('form.ambient-light-config .pn-preset-import');
  await button.waitFor();
  const [chooser] = await Promise.all([gmPage.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles({ name: 'presets.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await gmPage.waitForFunction(() => [...document.querySelectorAll('#notifications li')].some((li) => /^Presets imported/.test(li.textContent.trim())));
  const seen = await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api.presets;
    const said = [...document.querySelectorAll('#notifications li')].map((li) => li.textContent.trim()).filter((text) => text.startsWith('Presets '));
    return { said, own: (await api.list()).map((p) => p.name), candle: api.builtins.find((p) => p.name === 'Candle').config.dim };
  });

  expect(seen.said).toContain('Presets imported: 2');
  expect(seen.said).toContain("Presets left out, each with a built-in preset's name: 1");
  expect(seen.own).toEqual(['E2E brazier', 'E2E lantern']);
  expect(seen.candle, 'the built-in Candle is as it was').not.toBe(9);
});
