import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_shadow_tint';
const WORLD = ['general.lightBlend', 'general.brightnessAt'];
const TINT = 'flags.penumbra.shadows.tint';

test.use({ launchOptions: { args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] } });

// A lamp with a wall to its right: the row through the lamp's middle is open floor to the left and shadow to the right.
test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([name, keys]) => {
    globalThis.e2eWorld = Object.fromEntries(keys.map((k) => [k, game.settings.get('penumbra', k)]));
    const scene = await Scene.create({
      name, width: 2000, height: 1200, padding: 0, grid: { size: 100, distance: 5 }, tokenVision: false, backgroundColor: '#ffffff',
      environment: { darknessLevel: 1, globalLight: { enabled: false } },
      walls: [{ c: [1100, 400, 1100, 800] }],
      lights: [{ x: 1000, y: 600, config: { dim: 40, bright: 20, color: null }, flags: { penumbra: { bounce: { mode: 'off' } } } }]
    });
    await scene.view();
  }, [SCENE, WORLD]);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(() => {
    globalThis.e2e = {
      lamp: canvas.scene.lights.contents[0],
      // The illumination's blue along the lamp's row, every 20 px outwards: open floor, then shadow.
      row: async () => {
        await new Promise((resolve) => setTimeout(resolve, 900));
        const { renderer } = canvas.app, box = canvas.effects.illumination, rt = PIXI.RenderTexture.create({ width: 2000, height: 1200 });
        renderer.render(box.lights, { renderTexture: rt, clear: true, transform: undefined });
        const px = renderer.extract.pixels(rt);
        rt.destroy(true);
        const blue = (x) => px[(600 * 2000 + x) * 4 + 2];
        const out = (dir) => Array.from({ length: 41 }, (_, i) => blue(1000 + dir * (i * 20 + (dir > 0 ? 120 : 0))));
        return { open: out(-1), shade: out(1).slice(0, 14) };
      }
    };
  });
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    for (const [k, v] of Object.entries(globalThis.e2eWorld ?? {})) await game.settings.set('penumbra', k, v);
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    delete globalThis.e2e;
    delete globalThis.e2eWorld;
  }, SCENE);
});

const CASES = [
  ['the default settings', {}, {}],
  ['lights not adding up, shown in full', {}, { 'general.lightBlend': 0, 'general.brightnessAt': 1 }],
  ['a dimmed lamp', { config: { luminosity: 0.25 } }, {}],
  ['a hard edge', { config: { attenuation: 0 } }, {}],
  ['a long fade', { config: { attenuation: 1 } }, {}],
  ['no Bright radius', { config: { bright: 0 } }, {}]
];

for (const [name, light, world] of CASES) {
  test(`a white Shadow Tint leaves the lit floor alone and lifts the shadow: ${name}`, async ({ gmPage }) => {
    const got = await gmPage.evaluate(async ([light, world, tint]) => {
      for (const [k, v] of Object.entries({ 'general.lightBlend': 1, 'general.brightnessAt': 0.5, ...world })) await game.settings.set('penumbra', k, v);
      await e2e.lamp.update(light);
      const bare = await e2e.row();
      await e2e.lamp.update({ [tint]: '#ffffff' });
      const tinted = await e2e.row();
      return { bare, tinted, failures: game.modules.get('penumbra').api.status().failures };
    }, [light, world, TINT]);
    expect(got.failures).toEqual([]);
    const added = got.tinted.open.map((v, i) => v - got.bare.open[i]);
    expect(Math.max(...added.map(Math.abs)), 'the lit floor, out to the end of the light').toBeLessThanOrEqual(3);
    expect(got.tinted.shade[5] - got.bare.shade[5], 'the shadow').toBeGreaterThan(20);
  });
}

test('a tint darker than the lamp shows in full, Bright part and Dim part alike', async ({ gmPage }) => {
  const shade = await gmPage.evaluate(async (tint) => {
    for (const [k, v] of [['general.lightBlend', 1], ['general.brightnessAt', 1]]) await game.settings.set('penumbra', k, v);
    await e2e.lamp.update({ config: { bright: 10, dim: 40, attenuation: 0 }, [tint]: '#202020' });
    return (await e2e.row()).shade;
  }, TINT);
  expect(Math.max(...shade) - Math.min(...shade)).toBeLessThanOrEqual(2);
  expect(shade[0]).toBeGreaterThan(65);
});

for (const kind of ['spotlight', 'directional light']) {
  test(`with no walls there is no shadow, and a ${kind}'s tint changes nothing`, async ({ gmPage }) => {
    const got = await gmPage.evaluate(async ([kind, tint]) => {
      for (const [k, v] of [['general.lightBlend', 1], ['general.brightnessAt', 0.5]]) await game.settings.set('penumbra', k, v);
      const scene = canvas.scene, api = game.modules.get('penumbra').api;
      await scene.deleteEmbeddedDocuments('Wall', scene.walls.map((w) => w.id));
      if (kind === 'spotlight') {
        await scene.deleteEmbeddedDocuments('AmbientLight', [e2e.lamp.id]);
        await api.spot.createSpotlight({ x: 600, y: 600, targetX: 1000, targetY: 600, elevation: 20, cone: 45, alpha: 0.5 });
        e2e.lamp = scene.lights.find((l) => l.flags.penumbra.spot.role === 'source');
        await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'off' });
      } else {
        await scene.deleteEmbeddedDocuments('AmbientLight', [e2e.lamp.id]);
        e2e.lamp = await api.directional.create({ scene, x: 1000, y: 600, rotation: 0, altitude: 40, epoch: 0 });
        await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'off' });
      }
      const frame = async () => {
        await new Promise((resolve) => setTimeout(resolve, 900));
        const { renderer } = canvas.app, rt = PIXI.RenderTexture.create({ width: 1400, height: 880 });
        renderer.render(canvas.effects.illumination.lights, { renderTexture: rt, clear: true });
        const px = renderer.extract.pixels(rt);
        rt.destroy(true);
        return px;
      };
      const bare = await frame();
      await e2e.lamp.update({ [tint]: '#ffffff' });
      const tinted = await frame();
      let added = 0, lit = 0, where = null;
      for (let i = 2; i < bare.length; i += 4) {
        // The light's own edge fades over 8 px along the scene's border.
        if (((i - 2) / 4) % 1400 < 12 || i < 12 * 1400 * 4) continue;
        lit = Math.max(lit, bare[i]);
        const d = Math.abs(tinted[i] - bare[i]);
        if (d > added) { added = d; where = [((i - 2) / 4) % 1400, Math.floor((i - 2) / 4 / 1400), bare[i], tinted[i]]; }
      }
      const tints = api.bounce.diagnose().simple.lifts.length;
      return { added, lit, where, tints, failures: api.status().failures };
    }, [kind, TINT]);
    expect(got.failures).toEqual([]);
    expect(got.lit, 'the light shines').toBeGreaterThan(100);
    expect(got.tints, 'the tint is planned').toBeGreaterThan(0);
    expect(got.added, `at x, y, before, after: ${got.where}`).toBeLessThanOrEqual(3);
  });
}
