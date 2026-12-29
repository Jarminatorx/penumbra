import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_sight_pace';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await game.settings.set('penumbra', 'general.quality', 'auto');
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

for (const [pace, ms] of [['5', 20], ['1', 50]]) test(`at Quality ${pace} a sliding token works out its sight every ${ms} ms, and where it stops`, async ({ gmPage }) => {
  test.setTimeout(120_000);
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate((pace) => game.settings.set('penumbra', 'general.quality', pace), pace);
  await gmPage.evaluate(async (name) => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const walls = Array.from({ length: 1500 }, () => {
      const x = rnd() * 6000, y = rnd() * 6000, a = rnd() * Math.PI, length = 50 + rnd() * 150;
      return { c: [x, y, x + Math.cos(a) * length, y + Math.sin(a) * length].map(Math.round), move: 0 };
    });
    const scene = await Scene.create({ name, width: 6000, height: 6000, padding: 0, tokenVision: true, walls, tokens: [{ name: 'Walker', x: 1000, y: 3000, sight: { enabled: true, range: 1000 } }] });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);

  const slide = await gmPage.evaluate(async () => {
    const token = canvas.tokens.placeables[0], ticker = canvas.app.ticker;
    token.control();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const real = token.initializeVisionSource, sources = token.initializeSources, update = token._onAnimationUpdate;
    let sights = 0, ms = 0, updates = 0, inUpdate = false, call = null;
    const calls = [];
    token.initializeVisionSource = function (...args) {
      const start = performance.now();
      if (call) call.sightAt = start;
      try { return real.apply(this, args); } finally { sights++; ms += performance.now() - start; }
    };
    token.initializeSources = function (...args) {
      if (inUpdate) calls.push(call = { askedAt: performance.now(), sightAt: null });
      try { return sources.apply(this, args); } finally { call = null; }
    };
    token._onAnimationUpdate = function (changed, ...args) { if ('x' in changed) updates++; inUpdate = true; try { return update.call(this, changed, ...args); } finally { inUpdate = false; } };
    // Headless Chromium draws this scene at 5 frames a second, too slow for any frame to be held; undrawn frames come fast enough.
    const { renderer } = canvas.app;
    renderer.render = () => {};
    await token.document.update({ x: 2500 });
    await token.movementAnimationPromise;
    const during = sights;
    await new Promise((resolve) => { let frames = 0; const wait = () => { if (++frames === 3) { ticker.remove(wait); resolve(); } }; ticker.add(wait); });
    delete renderer.render;
    for (const name of ['initializeVisionSource', 'initializeSources', '_onAnimationUpdate']) delete token[name];
    // The module reads its clock between askedAt and sightAt, so each wait below errs on the side the pace allows.
    const heldFor = [], apart = [];
    let last = null;
    for (const { askedAt, sightAt } of calls) {
      if (sightAt === null) { heldFor.push(last ? askedAt - last.sightAt : Infinity); continue; }
      if (last) apart.push(sightAt - last.askedAt);
      last = { askedAt, sightAt };
    }
    const centre = token.document.getCenterPoint(), failures = game.modules.get('penumbra').api.status().failures;
    return {
      updates, asked: calls.length, during, held: heldFor.length, after: sights - during, msEach: ms / sights,
      longestHeld: heldFor.length ? Math.max(...heldFor) : 0, closest: apart.length ? Math.min(...apart) : null,
      seenFrom: { x: token.vision.x, y: token.vision.y }, centre: { x: centre.x, y: centre.y }, failures
    };
  });
  console.log(`sight pace: ${JSON.stringify(slide)}`);
  expect(slide.seenFrom.x).toBeCloseTo(slide.centre.x, 0);
  expect(slide.seenFrom.y).toBeCloseTo(slide.centre.y, 0);
  expect(slide.asked, 'every frame that moves the token asks for its sight').toBe(slide.updates);
  expect(slide.during, 'the sight is worked out on the way').toBeGreaterThan(1);
  expect(slide.longestHeld, `a frame goes without only within ${ms} ms of the last sight`).toBeLessThan(ms);
  expect(slide.closest, `two sights are at least half of ${ms} ms apart`).toBeGreaterThanOrEqual(ms / 2);
  expect(slide.failures).toEqual([]);
});
