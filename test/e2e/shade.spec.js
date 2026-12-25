import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_shade';
const LIT = { x: 750, y: 350 }, SHADED = { x: 250, y: 350 };

async function settle(gmPage) {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
}

async function openScene(gmPage, data) {
  await settle(gmPage);
  await gmPage.evaluate(async ({ name, data }) => {
    const base = { name, width: 1000, height: 800, padding: 0, grid: { size: 100, distance: 5 }, tokenVision: false, environment: { darknessLevel: 1 } };
    await (await Scene.create({ ...base, ...data })).view();
  }, { name: SCENE, data });
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
}

// Another module's part: black over the scene's left half, clear over its right.
async function shadeLeftHalf(gmPage) {
  await gmPage.evaluate(() => {
    const picture = document.createElement('canvas');
    picture.width = 2;
    picture.height = 1;
    const context = picture.getContext('2d');
    context.fillStyle = '#000000';
    context.fillRect(0, 0, 1, 1);
    context.fillStyle = '#ffffff';
    context.fillRect(1, 0, 1, 1);
    const texture = PIXI.Texture.from(picture, { scaleMode: PIXI.SCALE_MODES.NEAREST });
    globalThis.e2eShade = game.modules.get('penumbra').api.provideShade('e2e-shade', () => ({ texture, rect: [0, 0, 1000, 800], format: 'penumbra-mural-v1' }));
  });
}

// The red the canvas shows at scene points, 0 to 1.
const redAt = (gmPage, points) => gmPage.evaluate((points) => {
  const { renderer, stage } = canvas.app, { gl } = renderer;
  renderer.render(stage);
  renderer.framebuffer.bind(null);
  return points.map((point) => {
    const { x, y } = canvas.stage.worldTransform.apply(point), pixel = new Uint8Array(4);
    gl.readPixels(Math.round(x * renderer.resolution), gl.drawingBufferHeight - 1 - Math.round(y * renderer.resolution), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return Number((pixel[0] / 255).toFixed(2));
  });
}, points);

async function setSoftShadows(gmPage, on) {
  await gmPage.evaluate((on) => game.settings.set('penumbra', 'softShadows.enabled', on), on);
  await gmPage.reload();
  await settle(gmPage);
}

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    globalThis.e2eShade?.withdraw();
    delete globalThis.e2eShade;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

async function expectShadeDrawn(gmPage) {
  await openScene(gmPage, { lights: [{ x: 500, y: 400, config: { dim: 40, bright: 40, luminosity: 0.5 } }] });
  await expect.poll(async () => (await redAt(gmPage, [LIT]))[0]).toBeGreaterThan(0.2);
  const [lit, before] = await redAt(gmPage, [LIT, SHADED]);
  expect(before, 'both points are as lit before').toBeCloseTo(lit, 1);

  await shadeLeftHalf(gmPage);
  await expect.poll(async () => (await redAt(gmPage, [SHADED]))[0]).toBeLessThan(lit / 2);
  expect((await redAt(gmPage, [LIT]))[0], 'the clear half stays as lit').toBeCloseTo(lit, 1);
  const dark = (await redAt(gmPage, [SHADED]))[0];

  await gmPage.evaluate(() => canvas.scene.lights.contents[0].update({ x: 600 }));
  await gmPage.waitForFunction(() => canvas.lighting.placeables[0].lightSource.data.x === 600);
  await expect.poll(() => redAt(gmPage, [SHADED]), 'the shade stays on the scene as its light moves').toEqual([dark]);
  expect((await redAt(gmPage, [LIT]))[0]).toBeCloseTo(lit, 1);

  await gmPage.evaluate(() => globalThis.e2eShade.withdraw());
  await expect.poll(async () => (await redAt(gmPage, [SHADED]))[0], 'a withdrawn shade is gone').toBeGreaterThan(lit / 2);
  expect(await gmPage.evaluate(() => game.modules.get('penumbra').api.status().failures)).toEqual([]);
}

test("another module's shade darkens a light where the module says", async ({ gmPage }) => {
  await expectShadeDrawn(gmPage);
});

test.describe('with Soft Shadows switched off for the world', () => {
  test.beforeEach(async ({ gmPage }) => { await setSoftShadows(gmPage, false); });
  test.afterEach(async ({ gmPage }) => { await setSoftShadows(gmPage, true); });

  test('the shade still draws', async ({ gmPage }) => {
    await expectShadeDrawn(gmPage);
  });
});

test('an animated light goes on moving after a shade comes to it', async ({ gmPage }) => {
  await openScene(gmPage, { lights: [{ x: 500, y: 400, config: { dim: 40, bright: 20, animation: { type: 'torch', speed: 5, intensity: 5 } } }] });
  await shadeLeftHalf(gmPage);
  const time = () => gmPage.evaluate(() => canvas.lighting.placeables[0].lightSource.layers.illumination.mesh.shader.uniforms.time);
  const was = await time();
  await expect.poll(time).not.toBe(was);
});

test('readLight gives each kind of light as its shadows use it', async ({ gmPage }) => {
  await openScene(gmPage, {
    lights: [
      { x: 200, y: 200, config: { dim: 20, bright: 10 } },
      { x: 200, y: 600, elevation: 10, config: { dim: 20, bright: 10 } },
      { x: 600, y: 200, elevation: 20, config: { dim: 20, bright: 10 } },
      { x: 600, y: 600, config: { dim: 20, bright: 10 } }
    ]
  });
  const read = await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api, [floor, raised, spot, sun] = canvas.scene.lights.contents;
    await api.spot.makeSpotlight(spot);
    await api.directional.makeDirectional(sun, { altitude: 40 });
    await new Promise((resolve) => setTimeout(resolve, 800));
    const of = (doc) => api.readLight(doc.object.lightSource);
    const [scenewide] = [...canvas.effects.lightSources.values()].filter((s) => s.constructor.sourceType === 'GlobalLight');
    return { floor: of(floor), raised: of(raised), spot: of(spot), sun: of(sun), scenewide: scenewide ? api.readLight(scenewide) : null, level: api.qualityLevel() };
  });
  expect(read.floor).toEqual({ type: 'point', x: 200, y: 200, z: null, floor: 0, radius: 400, direction: null, bulb: { px: 25 } });
  expect(read.raised).toMatchObject({ type: 'point', z: 10, floor: 0 });
  expect(read.spot).toMatchObject({ type: 'spot', x: 600, y: 200, z: expect.any(Number), direction: null });
  expect(read.spot.z).toBeGreaterThan(read.spot.floor);
  expect(read.sun).toMatchObject({ type: 'directional', z: null, floor: 0, direction: { toLight: expect.any(Number), altitude: 40 }, bulb: { deg: expect.any(Number) } });
  expect(read.scenewide).toBeNull();
  expect([1, 2, 3, 4, 5]).toContain(read.level);
});
