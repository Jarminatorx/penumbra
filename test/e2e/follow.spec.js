import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_follow';
const AWAY = `${SCENE}_away`;

async function openScene(gmPage) {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({
      name, width: 2000, height: 2000, padding: 0, grid: { size: 100 },
      tokens: [{ name: 'Ann', x: 300, y: 300, elevation: 2 }, { name: 'Bo', x: 1200, y: 300, elevation: 0, width: 2, height: 1 }],
      lights: [{ x: 800, y: 900, elevation: 6, config: { dim: 4, bright: 2 } }]
    });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(async (id) => {
    const at = (path) => import(`/modules/${id}/scripts/${path}`);
    const [follow, lights] = await Promise.all([at('light/animate/follow.js'), at('host/scene/lights.js')]);
    const frames = (n = 3) => new Promise((resolve) => { let left = n; const step = () => (--left > 0 ? requestAnimationFrame(step) : resolve()); requestAnimationFrame(step); });
    const token = (name) => canvas.scene.tokens.find((t) => t.name === name);
    const saves = [];
    // Foundry reports a following light's save with no changed fields: the light already stands there on this client.
    const hook = Hooks.on('updateAmbientLight', (doc, changes, options) => { if (options.penumbraFollow) saves.push([doc.x, doc.y, doc.elevation]); });
    globalThis.e2e = {
      id, api: game.modules.get(id).api, follow, lights, frames, token, saves, hook,
      light: canvas.scene.lights.contents[0],
      wait: async (ms) => { await new Promise((resolve) => setTimeout(resolve, ms)); await frames(); },
      at: (doc = e2e.light) => [doc.x, doc.y, doc.elevation],
      menu: () => [...document.querySelectorAll('nav.pn-field-menu button')].map((el) => el.textContent.trim())
    };
  }, 'penumbra');
}

const pick = async (gmPage, label) => {
  await gmPage.locator('nav.pn-field-menu button', { hasText: label }).click();
  await gmPage.waitForTimeout(500);
};

test.beforeEach(async ({ gmPage }) => { await openScene(gmPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    document.querySelectorAll('nav.pn-field-menu').forEach((el) => el.remove());
    if (globalThis.e2e) Hooks.off('updateAmbientLight', e2e.hook);
    delete globalThis.e2e;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name.startsWith(name)).map((s) => s.id));
  }, SCENE);
});

test("a linked light sits on its token and moves with it, saved once where the token stops", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, follow, light, token } = e2e;
    const ann = token('Ann');
    const out = { height: follow.linkHeight(ann), before: e2e.at() };
    await api.follow.link(light, ann);
    await e2e.wait(300);
    out.linked = { at: e2e.at(), flag: api.follow.of(light) };
    e2e.saves.length = 0;
    const move = ann.update({ x: 900, y: 300 });
    await e2e.wait(120);
    out.onTheWay = { at: e2e.at(), saves: e2e.saves.length };
    await move;
    await ann.object?.animationContexts?.values?.().next?.().value?.promise;
    await e2e.wait(1200);
    out.stopped = { at: e2e.at(), saves: e2e.saves.slice() };
    await ann.update({ elevation: 5 });
    await e2e.wait(800);
    out.raised = e2e.at();
    return out;
  });

  expect(seen.height, "two thirds of the token's height").toBeGreaterThan(0);
  expect(seen.linked.at, "on the token's centre, above its elevation").toEqual([350, 350, 2 + seen.height]);
  expect(seen.linked.flag).toMatchObject({ dx: 0, dy: 0, dz: seen.height, was: 6 });
  expect(seen.onTheWay.at[0], 'the light moves while the token is on its way').toBeGreaterThan(350);
  expect(seen.onTheWay.at[0]).toBeLessThan(950);
  expect(seen.onTheWay.saves, 'nothing is saved on the way').toBe(0);
  expect(seen.stopped.at).toEqual([950, 350, 2 + seen.height]);
  expect(seen.stopped.saves, 'one save, where the token stopped').toEqual([[950, 350, 2 + seen.height]]);
  expect(seen.raised, "the light rises with its token").toEqual([950, 350, 5 + seen.height]);
});

test('a token dragged with the mouse pulls its light during the drag', async ({ gmPage }) => {
  const toClient = (x, y) => gmPage.evaluate(([px, py]) => {
    const p = canvas.stage.worldTransform.apply({ x: px, y: py }), r = canvas.app.view.getBoundingClientRect();
    return { x: r.left + p.x * (r.width / canvas.app.renderer.screen.width), y: r.top + p.y * (r.height / canvas.app.renderer.screen.height) };
  }, [x, y]);
  await gmPage.evaluate(async () => {
    await e2e.api.follow.link(e2e.light, e2e.token('Ann'));
    canvas.tokens.activate();
    await canvas.pan({ x: 1000, y: 1000, scale: 0.5 });
    await e2e.wait(500);
    e2e.saves.length = 0;
  });
  const from = await toClient(350, 350), to = await toClient(350, 950);

  await gmPage.mouse.move(from.x, from.y);
  await gmPage.mouse.move(from.x + 2, from.y + 2);
  await gmPage.waitForFunction(() => e2e.token('Ann').object.hover, null, { timeout: 15000 });
  await gmPage.mouse.down();
  await gmPage.mouse.move(to.x, to.y, { steps: 12 });
  // Foundry handles the drag a frame at a time, well behind the pointer on a busy machine.
  await gmPage.waitForFunction(() => canvas.tokens.preview.children[0]?.y >= 900, null, { timeout: 15000 });
  await gmPage.waitForTimeout(300);
  const during = await gmPage.evaluate(() => ({ at: e2e.at(), saves: e2e.saves.length, token: [e2e.token('Ann').x, e2e.token('Ann').y] }));
  await gmPage.mouse.up();
  await gmPage.waitForTimeout(2000);
  const after = await gmPage.evaluate(() => ({ at: e2e.at(), token: [e2e.token('Ann').x, e2e.token('Ann').y], saves: e2e.saves.length }));

  expect(during.token, 'the token itself is not saved yet').toEqual([300, 300]);
  expect(during.at[1], 'the light follows the drag preview').toBeGreaterThan(700);
  expect(during.saves).toBe(0);
  expect(after.token[1]).toBeGreaterThan(700);
  expect(after.at.slice(0, 2), "saved on the token's new centre").toEqual([after.token[0] + 50, after.token[1] + 50]);
  expect(after.saves).toBeGreaterThan(0);
});

test('a linked light moved by hand opens a menu: keep the offset, link to the token under it, detach, or cancel', async ({ gmPage }) => {
  await gmPage.evaluate(async () => { await e2e.api.follow.link(e2e.light, e2e.token('Ann')); await e2e.wait(300); });
  const moveByHand = async (x, y) => {
    await gmPage.evaluate(async ([px, py]) => { await e2e.light.update({ x: px, y: py }); }, [x, y]);
    await gmPage.waitForTimeout(900);
  };
  const state = () => gmPage.evaluate(() => ({ at: e2e.at(), flag: e2e.api.follow.of(e2e.light), menu: e2e.menu() }));

  await moveByHand(500, 350);
  const asked = await state();
  await pick(gmPage, 'Keep link, offset');
  const kept = await state();
  await gmPage.evaluate(async () => { await e2e.token('Ann').update({ x: 300, y: 700 }); await e2e.wait(1500); });
  const carried = await state();

  await moveByHand(600, 900);
  await pick(gmPage, 'Cancel (back by the token)');
  const cancelled = await state();

  await moveByHand(1300, 350);
  const overBo = await state();
  await pick(gmPage, 'Link to Bo');
  const relinked = await state();

  await moveByHand(1600, 1600);
  const far = await state();
  await pick(gmPage, 'Detach, back to');
  const detached = await state();

  expect(asked.menu, 'the choices for a light that is still linked').toEqual(expect.arrayContaining(['Keep link, offset', 'Detach, keep this elevation', 'Cancel (back by the token)']));
  expect(asked.menu.some((l) => l.startsWith('Link to')), 'no other token under the light').toBe(false);
  expect(asked.flag, 'still linked at the old offset until a choice').toMatchObject({ dx: 0, dy: 0 });
  expect(kept.flag, 'the new offset beside the token').toMatchObject({ dx: 150, dy: 0 });
  expect(kept.menu).toEqual([]);
  expect(carried.at.slice(0, 2), 'the offset is kept as the token moves').toEqual([500, 750]);
  expect(cancelled.at.slice(0, 2), 'cancel puts it back by the token').toEqual([500, 750]);
  expect(cancelled.flag).toMatchObject({ dx: 150, dy: 0 });
  expect(overBo.menu).toEqual(expect.arrayContaining(['Link to Bo']));
  expect(relinked.flag.token).not.toBe(asked.flag.token);
  expect(relinked.at.slice(0, 2), "on the 2×1 token's centre").toEqual([1300, 350]);
  expect(far.menu.some((l) => l.startsWith('Detach, back to 6')), 'the menu names the elevation from before the link').toBe(true);
  expect(detached.flag, 'no longer linked').toBeNull();
  expect(detached.at, 'where it was dropped, at its old elevation').toEqual([1600, 1600, 6]);
});

test('a move from the sheet or a new elevation keeps the link at the new offset, with no menu', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, light, token } = e2e;
    await api.follow.link(light, token('Ann'));
    await e2e.wait(300);
    const dz = api.follow.of(light).dz;
    await light.update({ elevation: light.elevation + 3 });
    await e2e.wait(900);
    const raised = { flag: api.follow.of(light), menu: e2e.menu() };
    await light.update({ x: 450, y: 350 }, { penumbraSheet: true });
    await e2e.wait(900);
    return { dz, raised, sheet: { flag: api.follow.of(light), menu: e2e.menu(), at: e2e.at() } };
  });

  expect(seen.raised.menu).toEqual([]);
  expect(seen.raised.flag.dz).toBeCloseTo(seen.dz + 3, 5);
  expect(seen.sheet.menu).toEqual([]);
  expect(seen.sheet.flag).toMatchObject({ dx: 100, dy: 0 });
});

test("a deleted token unlinks its lights, an old target link is read, and a directional light takes no link", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, follow, light, token } = e2e;
    const out = {};
    const made = await api.spot.createSpotlight({ x: 500, y: 1500, elevation: 4, targetX: 900, targetY: 1500, range: 12 });
    const source = made.find((l) => l.flags.penumbra?.spot?.role === 'source'), target = made.find((l) => l.flags.penumbra?.spot?.role === 'target');
    const sun = await api.directional.create({ rotation: 0 });
    out.canFollow = { point: follow.canFollow(light), spot: follow.canFollow(source), target: follow.canFollow(target), directional: follow.canFollow(sun) };

    await target.update({ 'flags.penumbra.spot.follow': token('Bo').id });
    await e2e.wait(300);
    out.legacy = api.follow.of(target);
    await api.follow.link(target, token('Bo'));
    await e2e.wait(300);
    out.relinked = { flag: api.follow.of(target), old: target.flags.penumbra.spot.follow ?? null, at: e2e.at(target) };
    await token('Bo').update({ x: 1200, y: 900 });
    await e2e.wait(1500);
    const aim = api.spot.getSpot(source.object).target;
    out.aim = [Math.round(aim.x), Math.round(aim.y)];

    await api.follow.link(light, token('Ann'));
    await token('Ann').delete();
    await e2e.wait(600);
    out.afterDelete = api.follow.of(light);
    return out;
  });

  expect(seen.canFollow).toEqual({ point: true, spot: true, target: true, directional: false });
  expect(seen.legacy, 'the old link under the spot flag').toMatchObject({ dx: 0, dy: 0, dz: 0, legacy: true });
  expect(seen.relinked.old, 'linking anew clears the old flag').toBeNull();
  expect(seen.relinked.flag.legacy).toBeUndefined();
  expect(seen.relinked.at.slice(0, 2)).toEqual([1300, 350]);
  expect(seen.aim, 'the spotlight aims at its target as the token carries it').toEqual([1300, 950]);
  expect(seen.afterDelete, 'a deleted token leaves its light unlinked').toBeNull();
});

test('in a scene nobody views, a linked light follows its token, keeps a new offset with no menu, and unlinks when its token goes', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async (name) => {
    const { api } = e2e;
    const away = await Scene.create({
      name, width: 2000, height: 2000, padding: 0, grid: { size: 100 },
      tokens: [{ name: 'Cy', x: 300, y: 300, elevation: 0 }], lights: [{ x: 800, y: 900, config: { dim: 4, bright: 2 } }]
    });
    const cy = away.tokens.contents[0], lamp = away.lights.contents[0];
    const out = { viewed: canvas.scene.name };
    await api.follow.link(lamp, cy);
    const dz = api.follow.of(lamp).dz;
    out.linked = e2e.at(lamp).slice(0, 2);
    await cy.update({ x: 900, y: 300 });
    await e2e.wait(700);
    out.followed = e2e.at(lamp);
    out.height = dz;
    await lamp.update({ x: 1100, y: 350 });
    await e2e.wait(900);
    out.moved = { flag: api.follow.of(lamp), menu: e2e.menu() };
    await cy.update({ x: 300, y: 700 });
    await e2e.wait(700);
    out.carried = e2e.at(lamp).slice(0, 2);
    await cy.delete();
    await e2e.wait(600);
    out.afterDelete = api.follow.of(lamp);
    return out;
  }, AWAY);

  expect(seen.viewed, 'the first scene stays on the canvas').toBe(SCENE);
  expect(seen.linked).toEqual([350, 350]);
  expect(seen.followed, "saved on the token's new centre").toEqual([950, 350, seen.height]);
  expect(seen.moved.menu, 'no menu for a light out of view').toEqual([]);
  expect(seen.moved.flag, 'the link holds the new offset').toMatchObject({ dx: 150, dy: 0 });
  expect(seen.carried, 'the light still follows, at its offset').toEqual([500, 750]);
  expect(seen.afterDelete, 'a deleted token leaves its light unlinked').toBeNull();
});

test("on a hex grid a linked light sits on its token's centre while the token moves and after it stops", async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    const hex = await Scene.create({
      name, width: 3000, height: 3000, padding: 0, grid: { type: CONST.GRID_TYPES.HEXODDQ, size: 100 },
      tokens: [{ name: 'Hex', x: 600, y: 600 }], lights: [{ x: 1500, y: 1500, config: { dim: 4, bright: 2 } }]
    });
    await hex.view();
  }, AWAY);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name, AWAY);
  const seen = await gmPage.evaluate(async () => {
    const { api } = e2e;
    const tok = canvas.scene.tokens.contents[0], lamp = canvas.scene.lights.contents[0];
    const centre = () => { const c = tok.getCenterPoint(); return [Math.round(c.x), Math.round(c.y)]; };
    const out = { squareCentre: [tok.x + 50, tok.y + 50] };
    await api.follow.link(lamp, tok);
    await e2e.wait(300);
    out.linked = { at: e2e.at(lamp).slice(0, 2), centre: centre(), drawn: [Math.round(tok.object.center.x), Math.round(tok.object.center.y)] };
    e2e.saves.length = 0;
    const to = tok.getSnappedPosition({ x: 1400, y: 900 });
    await tok.update({ x: to.x, y: to.y });
    await e2e.wait(2000);
    out.stopped = { at: e2e.at(lamp).slice(0, 2), centre: centre(), saves: e2e.saves.map((save) => save.slice(0, 2)) };
    return out;
  });

  expect(seen.linked.centre, 'a hex is wider than a square of the same size').not.toEqual(seen.squareCentre);
  expect(seen.linked.centre).toEqual(seen.linked.drawn);
  expect(seen.linked.at).toEqual(seen.linked.centre);
  expect(seen.stopped.at, "on the centre of the token where it stopped").toEqual(seen.stopped.centre);
  expect(seen.stopped.saves, 'one save, on that centre').toEqual([seen.stopped.centre]);
});

test.describe('a refused link', () => {
  test.use({ ignoreErrors: [/couldn't link the light/] });

  // The page lists a failure until it reloads, and later specs expect that list empty.
  test.afterEach(async ({ gmPage }) => {
    await gmPage.reload();
    await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading);
  });

  test("linking a light to a token its scene lacks is refused, listed as a failure, and leaves the light as it was", async ({ gmPage }) => {
    const seen = await gmPage.evaluate(async () => {
      const { api, light } = e2e;
      const before = e2e.at();
      const refusal = await api.follow.link(light, 'no-such-token').then(() => null, (err) => err.message);
      const listed = game.modules.get(e2e.id).api.status().failures.filter((failure) => failure.message.includes("couldn't link the light"));
      return { before, refusal, listed: listed.map((failure) => failure.error), after: e2e.at(), flag: api.follow.of(light) };
    });

    expect(seen.refusal, 'the call rejects and names the token').toContain('no-such-token');
    expect(seen.listed.length).toBe(1);
    expect(seen.listed[0]).toContain('no-such-token');
    expect(seen.flag).toBeNull();
    expect(seen.after).toEqual(seen.before);
  });
});
