import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_sight_pace';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('a sliding token works out its sight in some frames, and where it stops', async ({ gmPage }) => {
  test.setTimeout(120_000);
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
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
    const real = token.initializeVisionSource;
    let sights = 0, ms = 0, updates = 0;
    token.initializeVisionSource = function (...args) {
      const start = performance.now();
      try { return real.apply(this, args); } finally { sights++; ms += performance.now() - start; }
    };
    const update = token._onAnimationUpdate;
    token._onAnimationUpdate = function (...args) { updates++; return update.apply(this, args); };
    await token.document.update({ x: 2500 });
    await token.movementAnimationPromise;
    const during = sights;
    await new Promise((resolve) => { let frames = 0; const wait = () => { if (++frames === 3) { ticker.remove(wait); resolve(); } }; ticker.add(wait); });
    delete token.initializeVisionSource;
    delete token._onAnimationUpdate;
    const centre = token.document.getCenterPoint(), failures = game.modules.get('penumbra').api.status().failures;
    return { updates, during, after: sights - during, msEach: ms / sights, seenFrom: { x: token.vision.x, y: token.vision.y }, centre: { x: centre.x, y: centre.y }, failures };
  });
  console.log(`sight pace: ${JSON.stringify(slide)}`);
  expect(slide.seenFrom.x).toBeCloseTo(slide.centre.x, 0);
  expect(slide.seenFrom.y).toBeCloseTo(slide.centre.y, 0);
  expect(slide.during).toBeGreaterThan(5);
  expect(slide.during).toBeLessThanOrEqual(slide.updates);
  expect(slide.failures).toEqual([]);
});
