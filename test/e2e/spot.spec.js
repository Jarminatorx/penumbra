import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_spot';

async function openScene(gmPage) {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async (name) => {
    const scene = await Scene.create({ name, width: 2000, height: 2000, padding: 0, grid: { size: 100 } });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(async (id) => {
    const at = (path) => import(`/modules/${id}/scripts/${path}`);
    const [descriptor, icon, placement, soft] = await Promise.all([at('host/scene/lights.js'), at('light/marker/control-icon.js'), at('light/types/spot/placement.js'), at('effects/soft-shadows/state.js')]);
    const frames = (n = 3) => new Promise((resolve) => { let left = n; const step = () => (--left > 0 ? requestAnimationFrame(step) : resolve()); requestAnimationFrame(step); });
    globalThis.e2e = {
      id, api: game.modules.get(id).api.spot, descriptor, icon, placement, soft, frames,
      settle: async (ms = 300) => { await new Promise((resolve) => setTimeout(resolve, ms)); await frames(); },
      flags: (doc) => doc.flags[id]?.spot ?? null,
      // A light four squares up, aimed four squares east along the floor.
      make: async (options = {}) => {
        const made = await game.modules.get(id).api.spot.createSpotlight({ x: 500, y: 1000, elevation: 4, targetX: 900, targetY: 1000, targetElevation: 0, range: 12, ...options });
        return made.find((l) => l.flags[id]?.spot?.role === 'source');
      },
      uniforms: (doc, layer = 'illumination') => { const l = doc.object.lightSource.layers[layer]; return (l.shader ?? l.mesh?.shader)?.uniforms ?? {}; },
      fragment: (doc, layer = 'illumination') => { const l = doc.object.lightSource.layers[layer]; return String((l.shader ?? l.mesh?.shader)?.program?.fragmentSrc ?? ''); }
    };
  }, 'penumbra');
}

test.beforeEach(async ({ gmPage }) => { await openScene(gmPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    globalThis.e2e?.placement.endPlacement();
    delete globalThis.e2e;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('a new spotlight: its target, its pool and its shader', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, flags, uniforms, fragment, soft } = e2e;
    const doc = await e2e.make();
    await e2e.settle(600);
    const target = canvas.scene.lights.get(flags(doc).targetId);
    const src = doc.object.lightSource, spot = api.getSpot(doc.object);
    const xs = spot.geom.outerPts.map((p) => p[0]), ys = spot.geom.outerPts.map((p) => p[1]);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    const hard = soft.lightState(src).hardShape?.points ?? src.shape.points;
    let outside = 0;
    for (let i = 0; i < hard.length; i += 2) if (hard[i] < box.x0 - 1 || hard[i] > box.x1 + 1 || hard[i + 1] < box.y0 - 1 || hard[i + 1] > box.y1 + 1) outside++;
    const u = uniforms(doc);
    return {
      count: canvas.scene.lights.size,
      names: [doc.name, target.name],
      roles: [flags(doc).role, flags(target).role],
      beam: api.getBeam(doc),
      sourceClass: src.constructor.name,
      coreClass: CONFIG.Canvas.lightSourceClass === foundry.canvas.sources.PointLightSource,
      targetLit: !!target.object.lightSource?.active,
      targetSize: [target.config.dim, target.config.bright],
      targetWalls: target.walls,
      sourceActive: src.active,
      elevation: src.data.elevation,
      radius: [src.data.dim, src.data.bright, spot.geom.radius, canvas.dimensions.maxR],
      rotation: [src.data.angle, src.data.rotation, src.data.attenuation],
      pool: { box, length: spot.geom.length, width: spot.geom.width },
      outside, hardPoints: hard.length / 2,
      spec: soft.lightState(src).spec ? { rect: soft.lightState(src).spec.rect, heights: soft.lightState(src).spec.heights } : null,
      shader: { hasSpot: fragment(doc).includes('spotEnabled'), enabled: u.spotEnabled, inner: u.spotCosInner, outer: u.spotCosOuter, dropoff: u.spotDropoff, light: Array.from(u.spotLight ?? []), axis: Array.from(u.spotAxis ?? []) },
      colorationHasSpot: fragment(doc, 'coloration').includes('spotEnabled'),
      diagnose: Object.keys(api.diagnose(doc.object) ?? {})
    };
  });

  expect(seen.count, 'the spotlight and its target').toBe(2);
  expect(seen.roles).toEqual(['source', 'target']);
  expect(seen.names[0]).toMatch(/^Spotlight \((\d+)\)$/);
  expect(seen.names[1], 'the target shares the number').toBe(seen.names[0].replace('Spotlight', 'Spotlight target'));
  expect(seen.beam).toMatchObject({ cone: 30, penumbra: 6, dropoff: 2, range: 12 });
  expect(seen.sourceClass).toBe('SpotLightSource');
  expect(seen.coreClass, "Foundry's light source class is left in place").toBe(true);
  expect(seen.targetLit, 'a target emits no light').toBe(false);
  expect(seen.targetSize[0], 'a target keeps a radius, so it has the size of a placeable').toBeGreaterThan(0);
  expect(seen.sourceActive).toBe(true);
  expect(seen.elevation, "the light is drawn on the target's floor").toBe(0);
  expect(seen.radius[0], 'the radius covers the pool').toBeGreaterThanOrEqual(seen.radius[2]);
  expect(seen.radius[0]).toBeLessThanOrEqual(Math.max(seen.radius[3], seen.radius[2] * 2 + 100));
  expect(seen.radius[1], 'a bright pool').toBe(seen.radius[0]);
  expect(seen.rotation).toEqual([360, 0, 0]);
  expect(seen.pool.box.x1, 'the pool lies east of the light').toBeGreaterThan(900);
  expect(seen.pool.length).toBeGreaterThan(seen.pool.width);
  expect(seen.outside, "the light's shape stays inside the pool").toBe(0);
  expect(seen.spec.heights, 'the bulb is at the light, its shadows on the target floor').toMatchObject({ z: 4, floor: 0, on: true });
  expect(seen.spec.rect[0], 'the shadow mask covers the pool alone').toBeCloseTo(seen.pool.box.x0 - 2, 0);
  expect(seen.spec.rect[2]).toBeCloseTo(seen.pool.box.x1 - seen.pool.box.x0 + 4, 0);
  expect(seen.shader.hasSpot).toBe(true);
  expect(seen.colorationHasSpot).toBe(true);
  expect(seen.shader.enabled).toBe(1);
  expect(seen.shader.inner).toBeGreaterThan(seen.shader.outer);
  expect(seen.shader.dropoff).toBe(2);
  expect(seen.shader.light[2], "the lamp is four squares above the floor, as a share of the light's radius").toBeCloseTo(400 / seen.radius[0], 3);
  expect(seen.shader.axis[0], 'the beam points east and down').toBeGreaterThan(0);
  expect(seen.shader.axis[2]).toBeLessThan(0);
  expect(seen.diagnose.length).toBeGreaterThan(0);
});

test('a beam change reaches the shader, and a dim pool has no bright light', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, uniforms } = e2e;
    const doc = await e2e.make();
    await e2e.settle(600);
    const read = () => ({ outer: uniforms(doc).spotCosOuter, dropoff: uniforms(doc).spotDropoff, width: api.getSpot(doc.object).geom.width, bright: doc.object.lightSource.data.bright, dim: doc.object.lightSource.data.dim });
    const out = { before: read() };
    await doc.update({ 'flags.penumbra.spot.cone': 60, 'flags.penumbra.spot.dropoff': 0 });
    await e2e.settle(600);
    out.wide = read();
    await doc.update({ 'flags.penumbra.spot.dim': true });
    await e2e.settle(600);
    out.dimPool = read();
    return out;
  });

  expect(seen.wide.outer, 'a wider cone').toBeLessThan(seen.before.outer);
  expect(seen.wide.width).toBeGreaterThan(seen.before.width);
  expect(seen.wide.dropoff).toBe(0);
  expect(seen.before.bright).toBe(seen.before.dim);
  expect(seen.dimPool.bright, 'the pool counts as dim light').toBe(0);
  expect(seen.dimPool.dim).toBeGreaterThan(0);
});

test('a moved target moves the pool, and a light below its target has none', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, flags } = e2e;
    const doc = await e2e.make();
    await e2e.settle(600);
    const target = canvas.scene.lights.get(flags(doc).targetId);
    const read = () => { const s = api.getSpot(doc.object); return { target: s.target && [s.target.x, s.target.y], reason: s.reason, hasPool: !!s.geom, active: doc.object.lightSource.active, at: [doc.x, doc.y] }; };
    const out = { east: read() };
    await target.update({ x: 500, y: 1400 });
    await e2e.settle(600);
    out.south = read();
    await target.update({ elevation: 9 });
    await e2e.settle(600);
    out.below = read();
    await target.update({ elevation: 0 });
    await e2e.settle(600);
    out.back = read();
    return out;
  });

  expect(seen.east.target).toEqual([900, 1000]);
  expect(seen.south.target, 'the pool follows the target').toEqual([500, 1400]);
  expect(seen.south.at, 'the light stays where it is').toEqual([500, 1000]);
  expect(seen.below).toMatchObject({ hasPool: false, reason: 'below', active: false });
  expect(seen.back).toMatchObject({ hasPool: true, active: true });
});

test('a sweep turns the beam with the clock and leaves the target where it is', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, flags } = e2e;
    const doc = await e2e.make();
    const target = canvas.scene.lights.get(flags(doc).targetId);
    const angle = () => { const t = api.getSpot(doc.object).target; return Math.atan2(t.y - doc.y, t.x - doc.x) * 180 / Math.PI; };
    await doc.update({ 'flags.penumbra.spot.sweep': { speed: 90, epoch: Date.now() } });
    await e2e.settle(200);
    const a0 = angle(), t0 = performance.now();
    await e2e.settle(1000);
    const a1 = angle(), seconds = (performance.now() - t0) / 1000;
    await doc.update({ 'flags.penumbra.spot.sweep': null });
    await e2e.settle(400);
    return { turned: ((a1 - a0) % 360 + 360) % 360, seconds, target: [target.x, target.y], stopped: angle() };
  });

  expect(seen.turned / seen.seconds, '90 degrees a second').toBeGreaterThan(70);
  expect(seen.turned / seen.seconds).toBeLessThan(110);
  expect(seen.target, 'the target document does not move').toEqual([900, 1000]);
  expect(seen.stopped, 'with the sweep off the beam points at the target again').toBeCloseTo(0, 0);
});

test('E and Q raise and lower a spotlight and its target when both are selected', async ({ gmPage }) => {
  await gmPage.evaluate(async () => {
    const doc = await e2e.make();
    await e2e.settle(400);
    canvas.lighting.activate();
    doc.object.control({ releaseOthers: true });
    canvas.lighting.get(e2e.flags(doc).targetId).control({ releaseOthers: false });
    e2e.doc = doc;
  });
  const read = () => gmPage.evaluate(() => [e2e.doc.elevation, canvas.scene.lights.get(e2e.flags(e2e.doc).targetId).elevation]);

  await gmPage.keyboard.press('e');
  await gmPage.waitForTimeout(700);
  const up = await read();
  await gmPage.keyboard.press('q');
  await gmPage.waitForTimeout(700);
  const down = await read();

  const unit = await gmPage.evaluate(() => canvas.scene.grid.distance);
  expect(up, 'both go up one grid distance').toEqual([4 + unit, unit]);
  expect(down).toEqual([4, 0]);
});

test('placing a spotlight: press for the light, release for the target, Escape to cancel', async ({ gmPage }) => {
  const toClient = (x, y) => gmPage.evaluate(([px, py]) => {
    const p = canvas.stage.worldTransform.apply({ x: px, y: py }), r = canvas.app.view.getBoundingClientRect();
    return { x: r.left + p.x * (r.width / canvas.app.renderer.screen.width), y: r.top + p.y * (r.height / canvas.app.renderer.screen.height) };
  }, [x, y]);
  await gmPage.evaluate(async () => { await canvas.pan({ x: 1000, y: 1000, scale: 0.5 }); e2e.placement.armPlacement(); });
  const a = await toClient(600, 800), b = await toClient(1200, 1100);

  await gmPage.mouse.move(a.x, a.y);
  await gmPage.mouse.down();
  await gmPage.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
  const preview = await gmPage.evaluate(() => canvas.interface.children.some((c) => c instanceof PIXI.Graphics && c.eventMode === 'none' && c.geometry?.graphicsData?.length > 0));
  await gmPage.mouse.move(b.x, b.y, { steps: 4 });
  await gmPage.mouse.up();
  await gmPage.waitForFunction(() => canvas.scene.lights.size === 2);
  const placed = await gmPage.evaluate(() => {
    const source = canvas.scene.lights.find((l) => e2e.flags(l)?.role === 'source'), target = canvas.scene.lights.get(e2e.flags(source).targetId);
    return { source: [Math.round(source.x), Math.round(source.y)], target: [Math.round(target.x), Math.round(target.y)], tint: source.config.color };
  });

  await gmPage.evaluate(() => e2e.placement.armPlacement());
  await gmPage.keyboard.press('Escape');
  await gmPage.mouse.move(a.x, a.y);
  await gmPage.mouse.down();
  await gmPage.mouse.move(b.x, b.y, { steps: 4 });
  await gmPage.mouse.up();
  await gmPage.waitForTimeout(600);
  const afterEscape = await gmPage.evaluate(() => canvas.scene.lights.size);

  expect(preview, 'a preview is drawn during the drag').toBe(true);
  expect(Math.abs(placed.source[0] - 600) + Math.abs(placed.source[1] - 800), 'the light where the button went down').toBeLessThan(6);
  expect(Math.abs(placed.target[0] - 1200) + Math.abs(placed.target[1] - 1100), 'the target where it came up').toBeLessThan(6);
  expect(placed.tint, 'no tint by default').toBeNull();
  expect(afterEscape, 'Escape cancels: the next drag places nothing').toBe(2);
});

test("a renamed spotlight renames its target, and a deleted one takes its target with it", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { flags } = e2e;
    const doc = await e2e.make();
    const target = canvas.scene.lights.get(flags(doc).targetId);
    const out = { first: [doc.name, target.name] };
    await doc.update({ name: 'Stage left (7)' });
    await e2e.settle(500);
    out.renamed = target.name;
    await target.update({ name: 'The pulpit' });
    await doc.update({ name: 'Stage right (7)' });
    await e2e.settle(500);
    out.own = target.name;
    await doc.delete();
    await e2e.settle(500);
    out.left = canvas.scene.lights.size;
    return out;
  });

  expect(seen.renamed, 'the target follows its spotlight').toBe('Stage left target (7)');
  expect(seen.own, 'a target with a name of its own keeps it').toBe('The pulpit');
  expect(seen.left, 'the target goes with its spotlight').toBe(0);
});

test("the standalone module's flags are read, and a null flag overrides them", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, descriptor } = e2e;
    const targets = await canvas.scene.createEmbeddedDocuments('AmbientLight', [
      { x: 900, y: 1000, config: { dim: 1, bright: 0 }, flags: { 'penumbra-spot': { spot: { role: 'target' } } } },
      { x: 900, y: 600, config: { dim: 1, bright: 0 }, flags: { 'penumbra-spot': { spot: { role: 'target' } } } }
    ]);
    const target = targets.find((l) => l.y === 1000), other = targets.find((l) => l.y === 600);
    const [doc] = await canvas.scene.createEmbeddedDocuments('AmbientLight', [
      { x: 500, y: 1000, elevation: 4, config: { dim: 4, bright: 2 }, flags: { 'penumbra-spot': { spot: { role: 'source', targetId: target.id, cone: 44, range: 12 } } } }
    ]);
    await e2e.settle(600);
    const read = () => ({ lightType: descriptor.lightType(doc), cone: api.getBeam(doc).cone, target: api.getSpot(doc.object)?.target && [api.getSpot(doc.object).target.x, api.getSpot(doc.object).target.y], source: doc.object.lightSource.constructor.name });
    const out = { legacy: read(), targetLit: !!target.object.lightSource?.active };
    await api.setTarget(doc, other);
    await e2e.settle(600);
    out.retargeted = { ...read(), stored: doc.flags.penumbra.spot };
    await doc.update({ 'flags.penumbra.spot': null });
    await e2e.settle(600);
    out.cleared = { lightType: descriptor.lightType(doc), source: doc.object.lightSource.constructor.name };
    return out;
  });

  expect(seen.legacy).toMatchObject({ lightType: 'spot', cone: 44, target: [900, 1000], source: 'SpotLightSource' });
  expect(seen.targetLit).toBe(false);
  expect(seen.retargeted).toMatchObject({ lightType: 'spot', cone: 44, target: [900, 600] });
  expect(seen.retargeted.stored, 'the new flag keeps the role and the beam').toMatchObject({ role: 'source', cone: 44 });
  expect(seen.cleared.lightType, 'a null flag wins over the old one').toBe('point');
  expect(seen.cleared.source).not.toBe('SpotLightSource');
});

test("a spotlight's icon points at its target, and both lights hide their radius", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { icon, flags } = e2e;
    const doc = await e2e.make({ targetX: 500, targetY: 1400 });
    canvas.lighting.activate();
    await e2e.settle(600);
    const target = canvas.scene.lights.get(flags(doc).targetId);
    const below = (c) => (c.children ?? []).flatMap((k) => [k, ...below(k)]);
    const grab = (light) => below(light.controls).filter((c) => c.visible !== false && c.hitArea).map((c) => (c.hitArea instanceof PIXI.Circle ? 'circle' : typeof c.hitArea.contains === 'function' ? 'shape' : 'other'));
    const ic = icon.iconOf(doc.object);
    return {
      picture: String(ic?.texture.baseTexture.cacheId ?? ''), rotation: ic ? ic.rotation * 180 / Math.PI : null, alpha: ic?.alpha,
      targetIcon: !!icon.iconOf(target.object),
      fields: [doc.object.field?.visible !== false && doc.object.field?.renderable !== false, target.object.field?.visible !== false && target.object.field?.renderable !== false],
      grab: [grab(doc.object), grab(target.object)],
      underControls: doc.object.children.indexOf(ic) < doc.object.children.indexOf(doc.object.controls),
      diagnosed: [e2e.api.diagnose(doc.object).display, e2e.api.diagnose(target.object).display].map((display) => [display.field, display.icon])
    };
  });

  expect(seen.picture).toMatch(/spot/);
  expect(seen.alpha).toBe(0.85);
  expect(seen.targetIcon, 'a target has its crosshair and no icon').toBe(false);
  expect(seen.fields, 'no radius circle on either').toEqual([false, false]);
  expect(seen.grab[0], 'the whole cone grabs the spotlight').toEqual(['shape']);
  expect(seen.grab[1], 'a circle grabs the target').toEqual(['circle']);
  expect(seen.underControls, "core's centre dot is drawn over the icon").toBe(true);
  expect(seen.diagnosed[0][0], 'the diagnosis reports the hidden radius circle').toMatch(/visible=false/);
  expect(seen.diagnosed[0][1], "and the spotlight's own icon").toMatch(/visible=true, eventMode=none/);
  expect(seen.diagnosed[1][1], 'a target has none').toBe('none');
});

test('dragging a target with the mouse re-aims the spotlight during the drag and saves on release', async ({ gmPage }) => {
  const toClient = (x, y) => gmPage.evaluate(([px, py]) => {
    const p = canvas.stage.worldTransform.apply({ x: px, y: py }), r = canvas.app.view.getBoundingClientRect();
    return { x: r.left + p.x * (r.width / canvas.app.renderer.screen.width), y: r.top + p.y * (r.height / canvas.app.renderer.screen.height) };
  }, [x, y]);
  await gmPage.evaluate(async () => {
    e2e.doc = await e2e.make();
    canvas.lighting.activate();
    await canvas.pan({ x: 1000, y: 1000, scale: 0.5 });
    canvas.lighting.releaseAll();
    await e2e.settle(600);
  });
  const aim = () => gmPage.evaluate(() => { const t = e2e.api.getSpot(e2e.doc.object).target; return [Math.round(t.x), Math.round(t.y)]; });
  const from = await toClient(900, 1000), to = await toClient(900, 1500);

  await gmPage.mouse.move(from.x, from.y);
  await gmPage.waitForTimeout(200);
  await gmPage.mouse.down();
  await gmPage.mouse.move(to.x, to.y, { steps: 12 });
  await gmPage.waitForTimeout(300);
  const during = await aim();
  const savedDuring = await gmPage.evaluate(() => { const t = canvas.scene.lights.get(e2e.flags(e2e.doc).targetId); return [t.x, t.y]; });
  await gmPage.mouse.up();
  await gmPage.waitForTimeout(800);
  const after = await aim();
  const saved = await gmPage.evaluate(() => { const t = canvas.scene.lights.get(e2e.flags(e2e.doc).targetId); return [t.x, t.y, e2e.doc.x, e2e.doc.y]; });

  expect(savedDuring, 'nothing is saved while the button is down').toEqual([900, 1000]);
  expect(during[1], 'the beam follows the dragged target').toBeGreaterThan(1300);
  expect(saved[1], 'the release saves the target').toBeGreaterThan(1300);
  expect(after).toEqual([Math.round(saved[0]), Math.round(saved[1])]);
  expect(saved.slice(2), 'the light stays where it is').toEqual([500, 1000]);
});

test("a spotlight that carries only the standalone module's flags shows its pool's outline while it or its target is selected", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const overlays = await import(`/modules/${e2e.id}/scripts/effects/soft-shadows/overlays.js`);
    const [target] = await canvas.scene.createEmbeddedDocuments('AmbientLight', [
      { x: 900, y: 1000, config: { dim: 1, bright: 0 }, flags: { 'penumbra-spot': { spot: { role: 'target' } } } }
    ]);
    const [doc] = await canvas.scene.createEmbeddedDocuments('AmbientLight', [
      { x: 500, y: 1000, elevation: 4, config: { dim: 4, bright: 2 }, flags: { 'penumbra-spot': { spot: { role: 'source', targetId: target.id, cone: 44, range: 12 } } } }
    ]);
    canvas.lighting.activate();
    await e2e.settle(600);
    const outlines = () => overlays.spotOutlines(canvas.lighting).length;
    const out = { ownFlag: e2e.flags(doc), unselected: outlines() };
    target.object.control();
    await e2e.frames();
    out.targetSelected = outlines();
    doc.object.control();
    await e2e.frames();
    out.lampSelected = outlines();
    return out;
  });

  expect(seen.ownFlag, 'the lamp has the old flag alone').toBeNull();
  expect(seen.unselected).toBe(0);
  expect(seen.targetSelected, 'the outline shows with the target selected').toBe(1);
  expect(seen.lampSelected).toBe(1);
});
