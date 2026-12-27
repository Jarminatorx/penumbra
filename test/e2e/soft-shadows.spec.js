import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_soft';

// Four lamps, far apart: one in a room with a pillar, one 4 units up beside a low wall, one over a hanging wall, one over a plain wall.
test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    const heights = (bottom, top) => ({ 'wall-profile': { bottom, top } });
    const lamp = (label, x, y, elevation = 0) => ({ x, y, elevation, config: { dim: 4.5, bright: 3 }, flags: { e2e: { name: label } } });
    const scene = await Scene.create({
      name, width: 5000, height: 1600, padding: 0, grid: { size: 100 }, environment: { darknessLevel: 1 },
      walls: [
        { c: [600, 300, 1100, 300] }, { c: [1100, 300, 1100, 1300] }, { c: [1100, 1300, 300, 1300] }, { c: [300, 1300, 300, 300] }, { c: [300, 300, 480, 300] },
        { c: [660, 560, 740, 560] }, { c: [740, 560, 740, 640] }, { c: [740, 640, 660, 640] }, { c: [660, 640, 660, 560] },
        { c: [1920, 850, 2080, 850], flags: heights(0, 2) },
        { c: [2920, 850, 3080, 850], flags: heights(1.6, null) },
        { c: [3920, 850, 4080, 850] }
      ],
      lights: [lamp('room', 700, 800), lamp('low', 2000, 800, 4), lamp('hang', 3000, 800, 4), lamp('plain', 4000, 800, 4)]
    });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(async () => {
    const soft = await import('/modules/penumbra/scripts/effects/soft-shadows/index.js');
    const api = game.modules.get('penumbra').api.softShadows;
    const doc = (name) => canvas.scene.lights.find((l) => l.flags.e2e?.name === name);
    const source = (name) => doc(name).object.lightSource;
    // The mask's red channel is the share of the bulb a point cannot see.
    const reader = (src) => {
      api.flush();
      const rt = api.maskFor(src), rect = api.maskRect(src), px = canvas.app.renderer.extract.pixels(rt), W = rt.width, H = rt.height;
      const at = (x, y) => px[(Math.floor((y - rect[1]) / rect[3] * H) * W + Math.floor((x - rect[0]) / rect[2] * W)) * 4] / 255;
      return { at, px, rect, W, H };
    };
    globalThis.e2e = { soft, api, doc, source, reader, T: soft._test, frames: (n) => new Promise((done) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : done()); step(); }) };
  });
  await gmPage.waitForFunction(() => ['room', 'low', 'hang', 'plain'].every((name) => e2e.api.maskFor(e2e.source(name))));
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    if (globalThis.e2eDefault !== undefined) await game.settings.set('wall-profile', 'defaultWallHeight', globalThis.e2eDefault);
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    delete globalThis.e2e; delete globalThis.e2eDefault;
  }, SCENE);
});

test("the mask Foundry's renderer draws is the worked-out one, texel for texel, with each shadow on the far side of its wall", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const at = (path) => import(`/modules/penumbra/scripts/core/soft-shadows/${path}`);
    const geo = { ...await at('geometry.js'), ...await at('wall-graph.js') };
    const src = e2e.source('room'), mask = e2e.reader(src), graph = e2e.api.graph(src), bulb = e2e.api.bulb(src);
    const light = { x: src.x, y: src.y, r: bulb.px, range: 450 }, loc = geo.locateLight(graph, light.x, light.y);
    let sum = 0, big = 0, n = 0;
    for (let j = 0; j < mask.H; j++) for (let i = 0; i < mask.W; i++) {
      const x = mask.rect[0] + (i + 0.5) / mask.W * mask.rect[2], y = mask.rect[1] + (j + 0.5) / mask.H * mask.rect[3];
      if (Math.hypot(x - light.x, y - light.y) > light.range) continue;
      const o = (j * mask.W + i) * 4;
      const error = Math.abs(geo.combineMask(mask.px[o] / 255, mask.px[o + 1] / 255) - geo.maskVisibility({ graph, loc }, light, x, y));
      n++; sum += error; if (error > 0.05) big++;
    }
    const d = e2e.api.diagnose(src);
    return {
      texels: n, mean: sum / n, off: big / n, bulb,
      behindPillar: mask.at(700, 450), besidePillar: mask.at(900, 500), below: mask.at(700, 1100), outside: mask.at(1130, 800),
      diagnose: { softened: d.softened, maskOn: d.maskOn, edgesFrom: d.edgesFrom, walls: d.wallCount, pending: d.pendingDraws, layers: Object.values(d.layers).map((l) => [l.patched, l.maskBound]) },
      drawnIsWide: d.areas.shape > d.areas.hard, detectIsWider: d.areas.detect > d.areas.hard
    };
  });

  expect(seen.texels).toBeGreaterThan(10000);
  expect(seen.mean, 'mean difference from the reference').toBeLessThan(0.01);
  expect(seen.off, 'share of texels more than 0.05 off').toBeLessThan(0.02);
  expect(seen.behindPillar, 'the pillar shades the floor north of it').toBeGreaterThan(0.9);
  expect([seen.besidePillar, seen.below].every((v) => v < 0.05), 'open floor is lit').toBe(true);
  expect(seen.outside, 'the room wall shades the floor east of it').toBeGreaterThan(0.9);
  expect(seen.diagnose).toMatchObject({ softened: true, maskOn: true, edgesFrom: 'polygon', pending: 0, layers: [[true, true], [true, true], [true, true]] });
  expect(seen.diagnose.walls, 'the walls Foundry swept for this lamp').toBeGreaterThanOrEqual(5);
  expect([seen.drawnIsWide, seen.detectIsWider], 'the drawn shape and the detection shape reach past the hard one').toEqual([true, true]);
});

test('a low wall casts a short shadow and a hanging wall lets light under it, for the picture and for the rules', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { T, api } = e2e;
    const read = (name) => {
      const src = e2e.source(name), mask = e2e.reader(src), d = api.diagnose(src), hides = T.lowShadowTest(src);
      const rule = (y, z) => (hides ? T.lowWallHides(hides, src.x, y, z) : null);
      return {
        px: { justBehind: mask.at(src.x, 870), past: mask.at(src.x, 950), before: mask.at(src.x, 830) },
        rules: { justBehind: rule(870, 0), past: rule(950, 0), before: rule(830, 0) },
        heights: { z: d.heights?.z, floor: d.heights?.floor, finite: T.stateOf(src).heights.finite },
        wall: d.walls?.find((w) => w.kind !== 'unused')?.kind ?? null
      };
    };
    const out = { low: read('low'), hang: read('hang'), plain: read('plain') };
    globalThis.e2eDefault = game.settings.get('wall-profile', 'defaultWallHeight');
    await game.settings.set('wall-profile', 'defaultWallHeight', 2);
    await e2e.frames(6);
    out.plainWithDefault = read('plain');
    const rules = await import('/modules/penumbra/scripts/effects/bounce/rules.js'), lowLamp = e2e.source('low'), alone = { condition: (source) => source === lowLamp };
    out.inside = { justBehind: canvas.effects.testInsideLight({ x: 2000, y: 870, elevation: 0 }, alone), past: canvas.effects.testInsideLight({ x: 2000, y: 950, elevation: 0 }, alone) };
    out.under = canvas.effects.testInsideLight({ x: 2000, y: 790, elevation: 0 }, alone);
    out.withBounce = { justBehind: canvas.effects.testInsideLight({ x: 2000, y: 870, elevation: 0 }), bounceLit: rules.simpleLitAt(2000, 870) };
    return out;
  });

  // A wall 2 units high, 50 px from a bulb 4 units up: its shadow is 50 × 2 / (4 − 2) = 50 px long.
  expect(seen.low.heights).toMatchObject({ z: 4, floor: 0 });
  expect(seen.low.heights.finite).toBeGreaterThan(0);
  expect(seen.low.wall).toBe('finite top');
  expect(seen.low.px.justBehind, 'shaded just behind the wall').toBeGreaterThan(0.8);
  expect(seen.low.px.past, 'lit again past the end of the shadow').toBeLessThan(0.1);
  expect(seen.low.px.before).toBeLessThan(0.05);
  expect(seen.low.rules, 'the rules follow the picture: unlit in the shadow, lit before the wall and past the shadow').toEqual({ justBehind: true, past: false, before: false });

  // A wall hanging from 1.6 units: light passes under it out to 50 × 1.6 / (4 − 1.6) = 33 px, then shadow.
  expect(seen.hang.wall).toBe('full top, hanging');
  expect(seen.hang.px.justBehind, 'lit under the hanging wall').toBeLessThan(0.1);
  expect(seen.hang.px.past, 'shaded further out').toBeGreaterThan(0.8);

  expect(seen.plain.px.past, 'a wall with no height shades all the floor behind it').toBeGreaterThan(0.9);
  expect(seen.plainWithDefault.px.justBehind, "with Wall Profile's Default Wall Height 2 it is a low wall").toBeGreaterThan(0.8);
  expect(seen.plainWithDefault.px.past).toBeLessThan(0.1);
  expect(seen.inside, "Foundry's lit test of the lamp alone: unlit in the short shadow, lit past it").toEqual({ justBehind: false, past: true });
  expect(seen.under, 'a token on the floor right under a lamp 4 units up, whose pool is 2 units wide, is lit').toBe(true);
  expect(seen.withBounce, "with every light counted, Bounce's glow in the shadow lets a token there be seen").toEqual({ justBehind: true, bounceLit: true });
});

test('a light draws its mask on the next frame, keeps it when nothing changed, and shows its old mask until the new one is drawn', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api } = e2e, lamp = e2e.doc('room');
    const before = api.maskFor(lamp.object.lightSource);
    const out = {};
    await lamp.update({ x: 720 });
    out.afterMove = { pending: api.diagnose(lamp.object.lightSource).pendingDraws, hasMask: !!api.maskFor(lamp.object.lightSource), bound: !!lamp.object.lightSource.layers.illumination.shader?.uniforms.penumbraMask };
    await e2e.frames(4);
    out.afterFrames = { pending: api.diagnose(lamp.object.lightSource).pendingDraws, rect: api.maskRect(lamp.object.lightSource).map(Math.round) };
    const drawn = api.maskFor(lamp.object.lightSource), current = canvas.app.renderer.renderTexture.current;
    lamp.object.initializeLightSource();
    out.unchanged = { pending: api.diagnose(lamp.object.lightSource).pendingDraws, sameMask: api.maskFor(lamp.object.lightSource) === drawn, targetLeft: canvas.app.renderer.renderTexture.current === current };
    out.hadMaskBefore = !!before;
    return out;
  });

  expect(seen.hadMaskBefore).toBe(true);
  expect(seen.afterMove.pending, 'the draw waits for the ticker').toBeGreaterThanOrEqual(1);
  expect(seen.afterMove, 'the rebuilt light is never without a mask').toMatchObject({ hasMask: true, bound: true });
  expect(seen.afterFrames.pending).toBe(0);
  expect(seen.unchanged, 'the same light again, nothing changed: its drawn mask is kept').toEqual({ pending: 0, sameMask: true, targetLeft: true });
});

test("a token in a soft edge counts as lit, one in full shadow does not, and the light's drawn shape is back afterwards", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(() => {
    const src = e2e.source('room'), state = e2e.T.stateOf(src), wide = src.shape, alone = { condition: (source) => source === src };
    // Points along a line that crosses the pillar's shadow edge, 150 px north of the pillar.
    const row = [];
    for (let x = 560; x <= 700; x += 4) row.push({ x, hard: state.hardShape.contains(x, 420), detect: state.detectShape.contains(x, 420), lit: canvas.effects.testInsideLight({ x, y: 420, elevation: 0 }, alone) });
    return {
      softEdge: row.filter((p) => !p.hard && p.detect), umbra: row.filter((p) => !p.detect),
      restored: src.shape === wide && src.shape !== state.detectShape
    };
  });

  expect(seen.softEdge.length, "points the hard shadow covers and the bulb's reach lights").toBeGreaterThan(0);
  expect(seen.softEdge.every((p) => p.lit)).toBe(true);
  expect(seen.umbra.length).toBeGreaterThan(0);
  expect(seen.umbra.every((p) => !p.lit)).toBe(true);
  expect(seen.restored).toBe(true);
});

test("a token's light shines from the top of the token, so a wall lower than the token casts a short shadow", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    await canvas.scene.createEmbeddedDocuments('Wall', [{ c: [4520, 1300, 4680, 1300], flags: { 'wall-profile': { bottom: 0, top: 0.4 } } }]);
    const [token] = await canvas.scene.createEmbeddedDocuments('Token', [{ name: 'torch', x: 4550, y: 1200, light: { dim: 4, bright: 2 }, flags: { 'wall-profile': { tokenHeight: 1 } } }]);
    await e2e.frames(8);
    const src = token.object.light, mask = e2e.reader(src), d = e2e.api.diagnose(src);
    // The bulb is 1 unit up and 50 px from a wall 0.4 units high: its shadow is 50 × 0.4 / (1 − 0.4) = 33 px long.
    return { heights: { z: d.heights.z, isToken: d.heights.isToken }, justBehind: mask.at(4600, 1315), past: mask.at(4600, 1370), wall: d.walls.find((w) => w.kind !== 'unused')?.kind };
  });

  expect(seen.heights).toEqual({ z: 1, isToken: true });
  expect(seen.wall).toBe('finite top');
  expect(seen.justBehind).toBeGreaterThan(0.6);
  expect(seen.past).toBeLessThan(0.1);
});

test('while a door swings, the still walls are copied from a kept picture and only the door is drawn; the picture is freed when it stops', async ({ gmPage }) => {
  await gmPage.evaluate(async () => {
    const [door] = await canvas.scene.createEmbeddedDocuments('Wall', [{ c: [560, 950, 660, 950], door: 1, ds: 0 }]);
    await e2e.frames(8);
    const perf = e2e.T.perf(), src = e2e.source('room');
    globalThis.e2eDoor = { door, base: { draws: perf.baseDraws ?? 0, copies: perf.baseCopies ?? 0 }, closed: e2e.reader(src).at(610, 1000), samples: [] };
    const sample = () => {
      const state = e2e.T.stateOf(e2e.source('room')), p = e2e.T.perf();
      e2eDoor.samples.push({ base: !!state.baseRt, dyn: !!state.dyn, copies: (p.baseCopies ?? 0) - e2eDoor.base.copies, moving: game.modules.get('slow-doors').api.isDoorMoving(door.id) });
      if (!e2eDoor.done) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    await door.update({ ds: 1 });
  });
  await gmPage.waitForFunction(() => e2eDoor.samples.some((s) => s.moving) && !e2eDoor.samples.at(-1).moving && !e2eDoor.samples.at(-1).base, null, { timeout: 30000 });
  const seen = await gmPage.evaluate(async () => {
    e2eDoor.done = true;
    await e2e.frames(4);
    const moving = e2eDoor.samples.filter((s) => s.moving), src = e2e.source('room');
    const out = { frames: moving.length, withBase: moving.filter((s) => s.base && s.dyn).length, copies: Math.max(...e2eDoor.samples.map((s) => s.copies)), freed: !e2e.T.stateOf(src).baseRt, closed: e2eDoor.closed, open: e2e.reader(src).at(610, 1000) };
    delete globalThis.e2eDoor;
    return out;
  });

  expect(seen.frames, 'frames with the door in motion').toBeGreaterThan(3);
  expect(seen.withBase, 'the still walls kept as a picture while it moves').toBeGreaterThan(0);
  expect(seen.copies).toBeGreaterThan(0);
  expect(seen.freed).toBe(true);
  expect(seen.closed, 'the shut door shades the floor behind it').toBeGreaterThan(0.9);
  expect(seen.open, 'the open doorway lets the light through').toBeLessThan(0.5);
});

test("on the Lighting layer each light has a dotted ring at its bulb's size, faint until the light is selected, and none off the layer", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const ring = () => canvas.interface.children.find((c) => c instanceof PIXI.Graphics && c.eventMode === 'none' && c.geometry.graphicsData.some((d) => d.lineStyle?.cap === 'round'));
    const peakAt = (g, x) => Math.max(0, ...g.geometry.graphicsData.filter((d) => Math.abs((d.shape.points?.[0] ?? d.shape.x) - x) < 60).map((d) => d.lineStyle?.alpha ?? 0));
    const out = { offLayer: !!ring()?.visible };
    canvas.lighting.activate();
    await e2e.frames(4);
    const g = ring(), lamp = e2e.doc('room'), bounds = g.getLocalBounds();
    out.onLayer = { visible: g.visible, drawn: g.geometry.graphicsData.length > 0, spansLamps: bounds.x < 700 && bounds.x + bounds.width > 4000, bulb: e2e.api.bulb(e2e.source('room')).px };
    out.faint = +peakAt(g, lamp.x).toFixed(2);
    lamp.object.control();
    await e2e.frames(4);
    out.selected = +peakAt(ring(), lamp.x).toFixed(2);
    lamp.object.release();
    canvas.tokens.activate();
    await e2e.frames(4);
    out.back = !!ring()?.visible;
    return out;
  });

  expect(seen.offLayer).toBe(false);
  expect(seen.onLayer).toMatchObject({ visible: true, drawn: true, spansLamps: true });
  expect(seen.faint, 'an unselected light: 30% of the ring').toBeCloseTo(0.27, 2);
  expect(seen.selected).toBeCloseTo(0.9, 2);
  expect(seen.back, 'hidden again off the Lighting layer').toBe(false);
});

test("a directional light's mask covers what is in view, follows a pan, and throws a wall's shadow to one side", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api } = e2e, lamp = e2e.doc('plain');
    await game.modules.get('penumbra').api.directional.makeDirectional(lamp, { altitude: 40 });
    await lamp.update({ rotation: 0 });
    await e2e.frames(10);
    const whole = api.maskRect(e2e.source('plain'));
    await canvas.pan({ x: 4000, y: 800, scale: 2 });
    await new Promise((r) => setTimeout(r, 600));
    const near = api.maskRect(e2e.source('plain')), screen = canvas.app.renderer.screen;
    const nearMask = api.maskFor(e2e.source('plain')), mask = e2e.reader(e2e.source('plain'));
    const shadow = { north: mask.at(4000, 790), south: mask.at(4000, 910) };
    const rectUniform = [...e2e.source('plain').layers.illumination.shader.uniforms.penumbraRect];
    await canvas.pan({ x: 700, y: 800, scale: 2 });
    await new Promise((r) => setTimeout(r, 600));
    const far = api.maskRect(e2e.source('plain'));
    return { whole, near, far, view: [screen.width / 2, screen.height / 2], texels: [nearMask.width, nearMask.height], shadow, rectUniform, d: api.diagnose(e2e.source('plain')).pendingDraws };
  });

  const covers = (rect, x, y) => rect[0] <= x && rect[1] <= y && rect[0] + rect[2] >= x && rect[1] + rect[3] >= y;
  expect(seen.near[2], 'zoomed in, the mask is narrower than the scene').toBeLessThan(5000);
  expect(seen.near[2]).toBeGreaterThanOrEqual(seen.view[0]);
  expect(covers(seen.near, 4000, 800) && !covers(seen.near, 700, 800), 'round the view, and not the far end of the scene').toBe(true);
  expect(covers(seen.far, 700, 800) && !covers(seen.far, 4000, 800), 'after a pan it is drawn round the new view').toBe(true);
  expect(seen.texels[0] / seen.near[2], 'no more than one texel a scene pixel').toBeLessThanOrEqual(1.01);
  const dark = Object.entries(seen.shadow).filter(([, v]) => v > 0.8).map(([side]) => side);
  expect(dark, "the wall's shadow lies on one side of it only").toHaveLength(1);
  expect(seen.rectUniform.every(Number.isFinite), "the light's own shader is told where the mask lies").toBe(true);
});

test("a directional light turned in place throws a wall's shadow to the other side, from a hull built for the new direction", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { T } = e2e, lamp = e2e.doc('plain');
    await game.modules.get('penumbra').api.directional.makeDirectional(lamp, { altitude: 40 });
    await lamp.update({ rotation: 0 });
    await canvas.pan({ x: 4000, y: 800, scale: 2 });
    await new Promise((r) => setTimeout(r, 600));
    const look = () => {
      const src = e2e.source('plain'), mask = e2e.reader(src), hull = T.stateOf(src).hull;
      return { north: mask.at(4000, 790), south: mask.at(4000, 910), hull, key: hull.key, at: [lamp.x, lamp.y], rect: e2e.api.maskRect(src).map(Math.round) };
    };
    const before = look();
    await lamp.update({ rotation: 180 });
    await new Promise((r) => setTimeout(r, 600));
    const after = look();
    const out = { rebuilt: after.hull !== before.hull, keys: [before.key, after.key] };
    for (const side of [before, after]) delete side.hull;
    return { ...out, before, after };
  });

  const dark = (side) => Object.entries({ north: side.north, south: side.south }).filter(([, v]) => v > 0.8).map(([name]) => name);
  expect(seen.after.at, 'the light stays where it is').toEqual(seen.before.at);
  expect(seen.after.rect, 'and so does its mask').toEqual(seen.before.rect);
  expect(dark(seen.before)).toHaveLength(1);
  expect(dark(seen.after)).toHaveLength(1);
  expect(dark(seen.after), 'the shadow lies on the other side of the wall').not.toEqual(dark(seen.before));
  expect(seen.rebuilt, "the wall's coverage is built again").toBe(true);
  expect(seen.keys[0]).not.toBe(seen.keys[1]);
});

test("a sighted token's view takes each light's soft edge, and a tall token behind a low wall shows above its shadow to a viewer who sees over the wall", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { T } = e2e, sv = T.softVision;
    // Foundry returns documents created together in any order.
    const made = await canvas.scene.createEmbeddedDocuments('Token', [
      { name: 'viewer', x: 1950, y: 700, sight: { enabled: true, range: 20 } },
      { name: 'giant', x: 1950, y: 815, flags: { 'wall-profile': { tokenHeight: 3 } } }
    ]);
    const viewer = made.find((t) => t.name === 'viewer'), giant = made.find((t) => t.name === 'giant');
    viewer.object.control();
    await e2e.frames(12);
    const view = () => ({ visible: giant.object.visible, revealed: sv.revealed, revealMeshes: sv.revealMeshes.size });
    const short = view();
    await viewer.update({ flags: { 'wall-profile': { tokenHeight: 3 } } });
    await e2e.frames(12);
    const src = e2e.source('low'), entry = sv.meshes.get(src);
    const hides = T.lowShadowTest(src);
    return {
      box: { name: sv.box?.name, inVision: !!sv.box?.parent, meshes: sv.meshes.size },
      lowLamp: { mesh: !!entry, visible: entry?.mesh.visible, maskBound: !!entry?.mesh.shader.uniforms.uMask, rect: [...(entry?.mesh.shader.uniforms.uRect ?? [])].map(Math.round) },
      shapeBack: src.shape.points.length > 0,
      giant: { inShadowOnTheFloor: hides(2000, 865), eyesClear: !T.lowWallHides(hides, 2000, 865, 0) },
      short, tall: view()
    };
  });

  expect(seen.box).toMatchObject({ name: 'penumbra-soft-vision', inVision: true });
  expect(seen.box.meshes).toBeGreaterThanOrEqual(1);
  expect(seen.lowLamp).toMatchObject({ mesh: true, visible: true, maskBound: true });
  expect(seen.shapeBack, "the light's own shape is back once Foundry has drawn its vision").toBe(true);
  expect(seen.giant.inShadowOnTheFloor).toBe(true);
  expect(seen.giant.eyesClear, 'a token 3 units tall stands higher than the shadow of a wall 2 units high').toBe(true);
  expect(seen.short, "the wall blocks a short viewer's sight, so the giant leaves no ghost").toEqual({ visible: false, revealed: 0, revealMeshes: 0 });
  expect(seen.tall, 'drawn into the view by its picture').toEqual({ visible: true, revealed: 1, revealMeshes: 1 });
});

test("the settings window previews a bulb size before it is saved, Visualize draws a light's shapes, and old or odd flags are read", async ({ gmPage }) => {
  await gmPage.evaluate(async () => { await game.settings.sheet.render({ force: true }); });
  const range = gmPage.locator('[name="penumbra.softShadows.bulbSize"]');
  await range.waitFor({ state: 'attached' });
  const seen = await gmPage.evaluate(async () => {
    const { api } = e2e, src = () => e2e.source('room');
    const stored = game.settings.get('penumbra', 'softShadows.bulbSize'), bulb0 = api.bulb(src()).px;
    const field = document.querySelector('[name="penumbra.softShadows.bulbSize"]'), input = field.querySelector('input[type=range]') ?? field;
    input.value = '1.5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await e2e.frames(6);
    const out = { previewed: api.diagnose(src()).preview.bulbSize, bulb: [bulb0, api.bulb(src()).px], unsaved: game.settings.get('penumbra', 'softShadows.bulbSize') === stored };
    await game.settings.sheet.close();
    await e2e.frames(6);
    out.dropped = !('bulbSize' in api.diagnose(src()).preview);
    out.bulbBack = api.bulb(src()).px;

    const { setVisualized } = await import('/modules/penumbra/scripts/light/marker/visualize.js');
    const lamp = e2e.doc('room'), count = () => canvas.interface.children.length;
    const before = count(), had = new Set(canvas.interface.children);
    setVisualized(lamp.id, true);
    await e2e.frames(4);
    const drawn = (c) => (c.geometry?.graphicsData?.length ?? 0) + (c.children ?? []).reduce((n, child) => n + drawn(child), 0);
    out.visualize = { added: count() - before, drawn: canvas.interface.children.filter((c) => !had.has(c)).reduce((n, c) => n + drawn(c), 0) };
    setVisualized(lamp.id, false);
    await e2e.frames(4);
    out.visualize.cleared = count() === before;

    const config = async (flags) => { await lamp.update({ flags: { '-=penumbra': null, '-=penumbra-soft-shadows': null } }); await lamp.update({ flags }); return api.config(lamp.object.lightSource); };
    out.legacy = (await config({ 'penumbra-soft-shadows': { shadows: { mode: 'off' } } })).on;
    out.merged = (await config({ 'penumbra-soft-shadows': { shadows: { mode: 'off' } }, penumbra: { shadows: { mode: 'on' } } })).on;
    out.tints = [(await config({ penumbra: { shadows: { tint: '#203040' } } })).tint, (await config({ penumbra: { shadows: { tint: '#000000' } } })).tint, (await config({ penumbra: { shadows: { tint: 'junk' } } })).tint];
    return out;
  });

  expect(seen.previewed, 'applied while the window is open').toBe(1.5);
  expect(seen.bulb[1]).toBeGreaterThan(seen.bulb[0]);
  expect(seen).toMatchObject({ unsaved: true, dropped: true, bulbBack: seen.bulb[0] });
  expect(seen.visualize.added).toBeGreaterThanOrEqual(1);
  expect(seen.visualize.drawn).toBeGreaterThan(0);
  expect(seen.visualize.cleared).toBe(true);
  expect([seen.legacy, seen.merged], "the standalone module's flags are read until the merged ones say otherwise").toEqual([false, true]);
  expect(seen.tints, 'a Shadow Tint of black, or one that is no colour, is none').toEqual(['#203040', '', '']);
});

test("the light sheet's Soft Shadows fields change the light as they change, Preview off shows it as it was, and closing unsaved puts it back", async ({ gmPage }) => {
  const id = await gmPage.evaluate(async () => { const sheet = e2e.doc('room').sheet; await sheet.render({ force: true }); return sheet.id; });
  const sheet = gmPage.locator(`[id="${id}"]`);
  await expect(sheet.locator('fieldset.pn-soft-shadows')).toBeAttached();
  const state = () => gmPage.evaluate(() => { const c = e2e.api.config(e2e.source('room')); return { on: c.on, size: c.size, saved: e2e.doc('room')._source.flags.penumbra?.shadows ?? null }; });
  const set = (name, value) => gmPage.evaluate(([field, v]) => {
    const el = e2e.doc('room').sheet.element.querySelector(`[name="flags.penumbra.shadows.${field}"]`);
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [name, value]);

  const before = await state();
  await set('bulb', '3');
  await gmPage.waitForFunction(() => e2e.api.config(e2e.source('room')).size === 1.5);
  const edited = await state();
  const preview = sheet.locator('footer .panel-footer-switch input');
  await preview.uncheck();
  await gmPage.waitForFunction((size) => e2e.api.config(e2e.source('room')).size === size, before.size);
  await preview.check();
  await gmPage.waitForFunction(() => e2e.api.config(e2e.source('room')).size === 1.5);
  await set('mode', 'off');
  await gmPage.waitForFunction(() => !e2e.api.config(e2e.source('room')).on);
  await gmPage.evaluate(() => e2e.doc('room').sheet.close());
  await gmPage.waitForFunction((size) => { const c = e2e.api.config(e2e.source('room')); return c.on && c.size === size; }, before.size);
  const closed = await state();

  expect(before.on).toBe(true);
  expect(edited.saved, 'the field saves as it changes').toMatchObject({ bulb: 3 });
  expect(closed.on).toBe(true);
  expect(closed.saved?.bulb ?? null, 'closed without saving, the bulb is the default again').toBeNull();
});

test("the Token sheet's Soft Shadows fields show on the token's light unsaved and drop when the sheet closes", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    // Foundry's Token sheet needs the token's actor.
    const actor = await Actor.create({ name: '__e2e_penumbra_torch', type: Object.keys(CONFIG.Actor.dataModels)[0] ?? game.documentTypes.Actor.find((t) => t !== 'base') });
    const [token] = await canvas.scene.createEmbeddedDocuments('Token', [{ name: 'torch', actorId: actor.id, x: 600, y: 700, light: { dim: 4, bright: 2 } }]);
    await e2e.frames(8);
    // While its sheet is open, Foundry draws the token's light from a preview copy.
    const light = () => canvas.effects.lightSources.find((source) => source.sourceId.startsWith(`Token.${token.id}`) && source.active), config = () => e2e.api.config(light()), saves = [];
    const settled = async () => { for (let i = 0; i < 120 && !light(); i++) await e2e.frames(1); };
    const hook = Hooks.on('updateToken', () => saves.push(1));
    await token.sheet.render({ force: true });
    await settled();
    const root = token.sheet.element, mode = root.querySelector('.tab[data-tab="light"] [name="flags.penumbra.shadows.mode"]');
    const out = { section: !!mode, before: config().on };
    mode.value = 'off';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    await e2e.frames(4);
    await settled();
    out.off = { on: config().on, dimmed: root.querySelectorAll('.pn-needs-on.pn-na').length, saves: saves.length };
    const bulb = root.querySelector('[name="flags.penumbra.shadows.bulb"]');
    mode.value = 'default';
    bulb.value = '3';
    bulb.dispatchEvent(new Event('input', { bubbles: true }));
    await e2e.frames(4);
    await settled();
    out.sized = { on: config().on, size: config().size, saves: saves.length };
    await token.sheet.close();
    await e2e.frames(4);
    await settled();
    out.closed = { on: config().on, sized: config().size === 1.5, flags: token.flags.penumbra?.shadows ?? null };
    Hooks.off('updateToken', hook);
    await token.delete();
    await actor.delete();
    return out;
  });

  expect(seen).toMatchObject({ section: true, before: true });
  expect(seen.off).toEqual({ on: false, dimmed: 1, saves: 0 });
  expect(seen.sized).toEqual({ on: true, size: 1.5, saves: 0 });
  expect(seen.closed).toEqual({ on: true, sized: false, flags: null });
});
