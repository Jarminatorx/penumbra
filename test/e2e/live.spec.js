import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_live';
const CHANNEL = 'module.penumbra';

let activeBefore = null;

async function openScene(gmPage, playerPage) {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  activeBefore = await gmPage.evaluate(async (name) => {
    const before = game.scenes.active?.id ?? null;
    const scene = await Scene.create({ name, width: 1000, height: 1000, padding: 0, grid: { size: 100 }, lights: [{ x: 500, y: 500, config: { dim: 4, bright: 2, color: '#ff9900', alpha: 0.5 } }] });
    // A player's canvas shows the active scene.
    await scene.activate();
    await scene.view();
    return before;
  }, SCENE);
  for (const page of [gmPage, playerPage]) {
    await page.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
    await page.evaluate((channel) => {
      const light = canvas.scene.lights.contents[0];
      const seen = { updates: 0, messages: [] };
      Hooks.on('updateAmbientLight', () => { seen.updates++; });
      game.socket.on(channel, (msg) => { seen.messages.push(msg); });
      globalThis.e2e = {
        light, seen, live: game.modules.get('penumbra').api.live,
        read: () => ({ color: String(light.config.color), alpha: light.config.alpha, shown: light.object?.lightSource?.data?.alpha ?? null, updates: seen.updates })
      };
    }, CHANNEL);
  }
}

test.beforeEach(async ({ gmPage, playerPage }) => { await openScene(gmPage, playerPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async ([name, before]) => {
    delete globalThis.e2e;
    if (before && game.scenes.get(before)) await game.scenes.get(before).activate();
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, [SCENE, activeBefore]);
});

test("a live change shows for the GM at once and for a player soon after, with nothing saved, and a clear undoes it", async ({ gmPage, playerPage }) => {
  const gmAtOnce = await gmPage.evaluate(() => { e2e.live(e2e.light, { config: { color: '#00ff00', alpha: 0.9 } }); return { ...e2e.read(), isLive: e2e.live.isLive(e2e.light) }; });
  await playerPage.waitForFunction(() => String(e2e.light.config.color) === '#00ff00');
  const player = await playerPage.evaluate(() => e2e.read());

  await gmPage.reload();
  await gmPage.waitForFunction((name) => globalThis.game?.ready && canvas.ready && canvas.scene?.name === name, SCENE);
  const saved = await gmPage.evaluate(() => { const l = canvas.scene.lights.contents[0]; return { color: String(l.config.color), alpha: l.config.alpha }; });

  await gmPage.evaluate(() => {
    const light = canvas.scene.lights.contents[0], live = game.modules.get('penumbra').api.live;
    live(light, { config: { alpha: 0.2 } });
    live.clear(light);
    globalThis.afterClear = { alpha: light.config.alpha, isLive: live.isLive(light) };
  });
  const afterClear = await gmPage.evaluate(() => globalThis.afterClear);
  await playerPage.waitForFunction(() => String(e2e.light.config.color) === '#ff9900' && e2e.light.config.alpha === 0.5);
  const playerCleared = await playerPage.evaluate(() => e2e.read());

  expect(gmAtOnce).toMatchObject({ color: '#00ff00', alpha: 0.9, shown: 0.9, isLive: true, updates: 0 });
  expect(player, 'the player sees it, with no document update').toMatchObject({ color: '#00ff00', alpha: 0.9, shown: 0.9, updates: 0 });
  expect(saved, 'a reload drops it: nothing was written').toEqual({ color: '#ff9900', alpha: 0.5 });
  expect(afterClear).toEqual({ alpha: 0.5, isLive: false });
  expect(playerCleared, "a clear puts the player's light back").toMatchObject({ color: '#ff9900', alpha: 0.5, updates: 0 });
});

test('a burst of live changes goes out as a few messages, the last value winning', async ({ gmPage, playerPage }) => {
  await gmPage.evaluate(() => { for (let i = 1; i <= 30; i++) e2e.live(e2e.light, { config: { alpha: i / 100 } }); });
  await playerPage.waitForFunction(() => e2e.light.config.alpha === 0.3);
  const player = await playerPage.evaluate(() => ({ count: e2e.seen.messages.length, last: e2e.seen.messages.at(-1), from: game.users.get(e2e.seen.messages[0].from)?.isGM }));

  expect(player.count, 'thirty calls in one burst').toBeLessThanOrEqual(3);
  expect(player.last).toMatchObject({ type: 'live', changes: { 'config.alpha': 0.3 }, clear: false });
  expect(player.from).toBe(true);
});

test("a player cannot make a live change, and a player's message is ignored", async ({ gmPage, playerPage }) => {
  const own = await playerPage.evaluate((channel) => {
    e2e.live(e2e.light, { config: { alpha: 0.1 } });
    const after = e2e.read();
    game.socket.emit(channel, { type: 'live', scene: canvas.scene.id, id: e2e.light.id, changes: { 'config.alpha': 0.1 }, clear: false, from: game.users.find((u) => u.isGM).id });
    return after;
  }, CHANNEL);
  await gmPage.waitForFunction(() => e2e.seen.messages.length > 0);
  const gm = await gmPage.evaluate(() => ({ ...e2e.read(), isLive: e2e.live.isLive(e2e.light), claimed: game.users.get(e2e.seen.messages[0].from)?.isGM }));

  expect(own.alpha, "the player's own light is unchanged").toBe(0.5);
  expect(gm.claimed, 'the message names a GM as its sender').toBe(true);
  expect(gm, 'the GM goes by who really sent it').toMatchObject({ alpha: 0.5, isLive: false });
});

test('a field saved for real during a live change is kept by the clear, and a duration clears by itself everywhere', async ({ gmPage, playerPage }) => {
  const gm = await gmPage.evaluate(async () => {
    const { light, live } = e2e;
    live(light, { config: { color: '#0000ff', alpha: 0.9 } });
    await light.update({ 'config.alpha': 0.7 });
    live.clear(light);
    const kept = { color: String(light.config.color), alpha: light.config.alpha };
    live(light, { config: { alpha: 0.25 } }, { duration: 400 });
    const during = light.config.alpha;
    await new Promise((resolve) => setTimeout(resolve, 900));
    return { kept, during, after: light.config.alpha, isLive: live.isLive(light) };
  });
  await playerPage.waitForFunction(() => e2e.light.config.alpha === 0.7);
  const player = await playerPage.evaluate(() => e2e.read());

  expect(gm.kept, 'the colour goes back; the saved alpha stays').toEqual({ color: '#ff9900', alpha: 0.7 });
  expect(gm.during).toBe(0.25);
  expect(gm).toMatchObject({ after: 0.7, isLive: false });
  expect(player).toMatchObject({ color: '#ff9900', alpha: 0.7 });
});
