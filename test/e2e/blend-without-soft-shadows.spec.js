import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_blend';

async function setAndReload(gmPage, moduleId, values) {
  await gmPage.evaluate(async ({ id, values }) => {
    for (const [key, value] of Object.entries(values)) await game.settings.set(id, key, value);
  }, { id: moduleId, values });
  await gmPage.reload();
  await gmPage.waitForFunction(() => globalThis.game?.ready && (canvas.ready || !game.scenes.viewed));
}

test.afterEach(async ({ gmPage, moduleId }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
  await setAndReload(gmPage, moduleId, { 'softShadows.enabled': true, 'general.lightBlend': 0, 'general.brightnessAt': 1 });
});

test('Lights add up and the Brightness curve work with Soft Shadows switched off', async ({ gmPage, moduleId }) => {
  await setAndReload(gmPage, moduleId, { 'softShadows.enabled': false, 'general.lightBlend': 0.5, 'general.brightnessAt': 0.5 });
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({
      name, width: 1000, height: 1000, padding: 0, grid: { size: 100 },
      lights: [{ x: 400, y: 500, config: { dim: 4, bright: 2, luminosity: 0.25 } }, { x: 600, y: 500, config: { dim: 4, bright: 2, luminosity: 0.75 } }]
    });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);

  const seen = await gmPage.evaluate(async (id) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const { brightnessScale } = await import(`/modules/${id}/scripts/host/render/brightness.js`);
    const status = game.modules.get(id).api.status();
    const lights = canvas.lighting.placeables.map((l) => l.lightSource);
    const uniforms = (src, layer) => src.layers[layer].shader?.uniforms ?? src.layers[layer].mesh?.shader?.uniforms ?? {};
    return {
      masked: lights.map((src) => 'penumbraEnabled' in uniforms(src, 'illumination')),
      levelCut: lights.map((src) => uniforms(src, 'illumination').penumbraLevelCut),
      wanted: lights.map((src) => 1 - brightnessScale(src.data.luminosity)),
      tintCut: lights.map((src) => uniforms(src, 'coloration').penumbraTintCut),
      companions: canvas.effects.illumination.lights.children.filter((c) => c._pnLight).length,
      softShadows: status.features.softShadows.active,
      exposure: status.features.exposure,
      blend: status.features.lightBlend
    };
  }, moduleId);

  expect(seen.softShadows).toBe(false);
  expect(seen.blend).toMatchObject({ active: true, error: null });
  expect(seen.exposure).toMatchObject({ active: true, error: null });
  expect(seen.masked, 'no shadow mask in the shaders').toEqual([false, false]);
  expect(seen.wanted[0]).toBeGreaterThan(0.1);
  expect(seen.levelCut[0], 'a light at Brightness 0.25 is dimmed by the curve').toBeCloseTo(seen.wanted[0], 5);
  expect(seen.tintCut[0]).toBeCloseTo(seen.wanted[0], 5);
  expect(seen.companions, 'each light has the companion that adds it to the others').toBe(2);
});
