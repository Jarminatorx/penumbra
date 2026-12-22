import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_low_wall';

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test("a token under a low wall's shadow is unlit, one whose eyes clear it is lit, and neither test leaks into the next", async ({ gmPage, moduleId }) => {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({
      name, width: 1000, height: 1000, padding: 0, grid: { size: 100 },
      walls: [{ c: [300, 500, 700, 500] }],
      tokens: [{ name: 'Low', x: 450, y: 550, elevation: 0 }, { name: 'High', x: 450, y: 550, elevation: 5 }]
    });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);

  const seen = await gmPage.evaluate(async (id) => {
    const api = game.modules.get(id).api;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const unit = canvas.scene.grid.distance;
    // A wall three squares high and a light at 45 degrees from the north: its shadow runs three squares south.
    await game.modules.get('wall-profile').api.setWallBounds(0, 3 * unit, [canvas.walls.placeables[0]]);
    const doc = await api.directional.create({ rotation: 0, altitude: 45 });
    // Bounce counts lifted shade as dim light; switched off here so the answer is the low-wall rule's alone.
    await doc.update({ 'flags.penumbra.bounce.dim': false });
    await wait(1500);
    const state = api.softShadows.diagnose(doc.object.lightSource);
    const lit = (x, y, elevation) => canvas.effects.testInsideLight({ x, y, elevation });
    const shape = (await import(`/modules/${id}/scripts/effects/soft-shadows/state.js`)).lightState(doc.object.lightSource).detectShape;
    const out = { softened: state.softened, finite: state.heights?.finite };
    out.low = lit(500, 600, 0.5 * unit);
    out.high = lit(500, 600, 5.5 * unit);
    out.directAfterHigh = shape.contains(500, 600);
    out.directWithElevation = shape.contains(500, 600, 5.5 * unit);
    out.lowAgain = lit(500, 600, 0.5 * unit);
    out.north = lit(500, 300, 0.5 * unit);
    await doc.update({ 'flags.penumbra.bounce.dim': true });
    await wait(1500);
    out.lowWithBounce = lit(500, 600, 0.5 * unit);
    return out;
  }, moduleId);

  expect(seen.softened).toBe(true);
  expect(seen.finite, 'the mask has a wall with a top').toBeGreaterThan(0);
  expect(seen.low, 'a token standing in the shadow, its eyes under its top').toBe(false);
  expect(seen.high, 'a token whose eyes are above the shadow').toBe(true);
  expect(seen.directAfterHigh, 'no elevation given: the floor, in shadow').toBe(false);
  expect(seen.directWithElevation).toBe(true);
  expect(seen.lowAgain).toBe(false);
  expect(seen.north, 'north of the wall is lit').toBe(true);
  expect(seen.lowWithBounce, "Bounce's light in the shadow counts as dim light").toBe(true);
});
