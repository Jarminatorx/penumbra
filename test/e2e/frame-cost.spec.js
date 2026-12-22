import { fileURLToPath } from 'node:url';
import { buildScene, test, expect } from 'foundry-test';

// A minute's run whose numbers depend on the machine: PENUMBRA_FRAME_COST=1 npx playwright test frame-cost
test.skip(!process.env.PENUMBRA_FRAME_COST, 'runs only when PENUMBRA_FRAME_COST is set');

// Headless Chromium draws in software unless told to use the GPU; a software frame of this scene takes 0.7 s.
test.use({ launchOptions: { args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : [] } });

const MACRO = fileURLToPath(new URL('../scenes/lights-and-shadows-check-macro.js', import.meta.url));
const MIST = {
  enabled: true, useDefaults: false, brightness: 1, falloff: 'quadratic', distance: null, sourceBlur: 0.5, sourceGlow: 0.5, fan: 2,
  rays: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null }, motes: { brightness: 0, density: 0.5, scale: 1, drift: 1, tint: null },
  mist: { brightness: 2, density: 0.8, scale: 1.5, drift: 1, tint: '#5fd0ff' },
};
const FRAMES = 300;
const HALL = { x: 1200, y: 500, scale: Number(process.env.PENUMBRA_FRAME_COST_ZOOM ?? 0.7) };
const SWITCHES = ['softShadows', 'spot', 'directional', 'volumes', 'bounce'].map((feature) => `${feature}.enabled`);
let before, made;

test.beforeEach(async ({ gmPage }) => {
  before = await gmPage.evaluate((keys) => keys.map((key) => game.settings.get('penumbra', key)), SWITCHES);
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async ([ids, keys, values]) => {
    await Scene.deleteDocuments(ids);
    for (const [i, key] of keys.entries()) await game.settings.set('penumbra', key, values[i]);
  }, [made?.scenes ?? [], SWITCHES, before]);
});

test('frame cost in the hall of 40 lamps with mist: at rest, panning and zooming', async ({ gmPage }, testInfo) => {
  test.setTimeout(300_000);
  await gmPage.setViewportSize({ width: 1600, height: 1000 });
  if (before.includes(false)) {
    await gmPage.evaluate(async (keys) => { for (const key of keys) await game.settings.set('penumbra', key, true); }, SWITCHES);
    await gmPage.reload();
    await gmPage.waitForFunction(() => window.game?.ready === true, undefined, { timeout: 60_000 });
  }
  made = await buildScene(gmPage, MACRO, { only: 'hall' });
  await gmPage.waitForFunction((id) => canvas.ready && canvas.scene?.id === id, made.scene, { timeout: 60_000 });

  const lamps = await gmPage.evaluate(async (mist) => {
    const hall = canvas.scene.lights.filter((d) => /^hall\d+$/.test(d.flags['guided-test']?.id ?? ''));
    await canvas.scene.updateEmbeddedDocuments('AmbientLight', hall.map((d) => ({ _id: d.id, 'flags.penumbra.volumes': mist })));
    return hall.length;
  }, MIST);
  expect(lamps).toBe(40);

  const measure = (move) => gmPage.evaluate(async ([frames, hall, move]) => {
    await canvas.pan(hall);
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const ticker = canvas.app.ticker, gl = canvas.app.renderer.gl, pixel = new Uint8Array(4);
    const soft = game.modules.get('penumbra').api.softShadows;
    const times = [];
    const hallLamps = canvas.scene.lights.filter((d) => /^hall\d+$/.test(d.flags['guided-test']?.id ?? ''));
    ticker.stop();
    soft.resetPerf();
    const began = performance.now();
    // The ticker skips an update that comes sooner than Foundry's frame cap allows, so it is given a clock 20 ms a frame.
    let clock = Math.max(ticker.lastTime, began);
    try {
      for (let i = 0; i < frames; i++) {
        // Triangle waves: 600 px wide at 8 px a frame; from half the zoom to twice it and back over 150 frames.
        if (move === 'pan') await canvas.pan({ x: hall.x + Math.abs(((i * 8) % 1200) - 600) - 300, y: hall.y, scale: hall.scale });
        if (move === 'zoom') await canvas.pan({ x: hall.x, y: hall.y, scale: hall.scale * 2 ** (Math.abs((i % 150) - 75) / 37.5 - 1) });
        // One lamp's bulb changes each frame, as a slider dragged on its sheet saves it.
        if (move === 'flags') await hallLamps[i % hallLamps.length].update({ 'flags.penumbra.shadows.bulb': 1 + (i % 7) * 0.5 });
        const start = performance.now();
        ticker.update(clock += 20);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        times.push(performance.now() - start);
      }
    } finally { ticker.start(); }
    const masks = soft.perf().masks, seconds = (performance.now() - began) / 1000;
    const held = soft.perfReading().masks;
    times.sort((a, b) => a - b);
    const round = (ms) => Math.round(ms * 100) / 100;
    return {
      mean: round(times.reduce((sum, ms) => sum + ms, 0) / times.length), median: round(times[times.length >> 1]), p95: round(times[Math.floor(times.length * 0.95)]),
      maskDraws: Math.round(masks.drawnPerSec * seconds), maskDrawsDeferred: Math.round(masks.deferredPerSec * seconds),
      maskMB: Math.round(held.bytes / 2 ** 20 * 10) / 10, largestMask: held.largest,
      wantedMB: Math.round(held.wantedBytes / 2 ** 20 * 10) / 10, texelFactor: Math.round(held.texelFactor * 100) / 100
    };
  }, [FRAMES, HALL, move]);

  const renderer = await gmPage.evaluate(() => {
    const gl = canvas.app.renderer.gl, info = gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown';
  });
  const result = { renderer, zoom: HALL.scale, frames: FRAMES, atRest: await measure('rest'), panning: await measure('pan'), zooming: await measure('zoom'), flagging: await measure('flags') };
  console.log(`frame cost, ms: ${JSON.stringify(result)}`);
  await testInfo.attach('frame-cost.json', { body: JSON.stringify(result, null, 2), contentType: 'application/json' });
  expect(result.atRest.mean).toBeGreaterThan(0);
});
