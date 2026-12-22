import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_directional';

// A wall across the middle of a 1000 px scene, as wide as two squares.
const WALL = [400, 500, 600, 500];

async function openScene(gmPage) {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([name, wall]) => {
    const scene = await Scene.create({ name, width: 1000, height: 1000, padding: 0, grid: { size: 100 }, walls: [{ c: wall }] });
    await scene.view();
  }, [SCENE, WALL]);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  // Helpers every step of this spec reads, kept on the page.
  await gmPage.evaluate(async (id) => {
    const at = (path) => import(`/modules/${id}/scripts/${path}`);
    const [descriptor, icon, flags, controls] = await Promise.all([at('light/descriptor.js'), at('light/marker/control-icon.js'), at('light/types/directional/flags.js'), at('light/types/directional/controls.js')]);
    const inside = (pts, x, y) => {
      let c = false;
      for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
        const xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    globalThis.e2e = {
      id, api: game.modules.get(id).api.directional, descriptor, icon, flags, controls, inside,
      frames: (n = 3) => new Promise((resolve) => { let left = n; const step = () => (--left > 0 ? requestAnimationFrame(step) : resolve()); requestAnimationFrame(step); }),
      dir: (doc) => doc.flags[id]?.directional ?? null
    };
  }, 'penumbra');
}

test.beforeEach(async ({ gmPage }) => { await openScene(gmPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async (name) => {
    delete globalThis.e2e;
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
  }, SCENE);
});

test('a new directional light: its source, its flags and its parallel shadow', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, descriptor, inside, dir, flags } = e2e;
    const doc = await api.create({ rotation: 0, altitude: 60, color: '#fff1d0' });
    await e2e.frames();
    const src = doc.object.lightSource, rect = canvas.dimensions.sceneRect, pts = descriptor.describeLight(src).reach;
    const wholeScene = src.shape.points.length === 8;
    const spec = descriptor.describeLight(src).softSpec({ heights: {} }, { size: 1 });
    const plain = await api.create({});
    const ordinary = (await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 100, y: 100 }]))[0];
    const diagnosis = api.diagnose(doc.object);
    // With its Soft Shadows off the light's own shape carries the hard parallel shadow.
    await doc.update({ [`flags.${e2e.id}.shadows.mode`]: 'off' });
    await e2e.frames();
    const hardPts = doc.object.lightSource.shape.points;
    const hard = { south: inside(hardPts, 500, 700), north: inside(hardPts, 500, 300), beside: inside(hardPts, 200, 700) };
    return {
      name: doc.name, plainName: plain.name, hard,
      sourceClass: src.constructor.name, lightType: src.penumbra?.lightType, sizeUnit: descriptor.describeLight(src).sizeUnit,
      coreClassKept: CONFIG.Canvas.lightSourceClass === foundry.canvas.sources.PointLightSource,
      flags: { altitude: dir(doc).altitude, orbit: dir(doc).orbit },
      source: { north: src.data.y < rect.y + rect.height / 4, centred: Math.abs(src.data.x - (rect.x + rect.width / 2)) < 1, angle: src.data.angle, flat: src.data.bright === src.data.dim, covers: src.data.dim >= Math.max(...[[rect.x, rect.y], [rect.x + rect.width, rect.y], [rect.x, rect.y + rect.height], [rect.x + rect.width, rect.y + rect.height]].map(([x, y]) => Math.hypot(x - src.data.x, y - src.data.y))) },
      shadow: { south: inside(pts, 500, 700), north: inside(pts, 500, 300), beside: inside(pts, 200, 700) }, wholeScene,
      spec: { hull: !!spec.hull, skipBounds: !!spec.skipBounds, detect: spec.detect, rect: spec.rect.map(Math.round), sceneRect: [rect.x, rect.y, rect.width, rect.height], centred: Math.abs(spec.x - (rect.x + rect.width / 2)) < 1e-6, farNorth: spec.y < rect.y - 1000 },
      potential: descriptor.describeLight(src).potential,
      plainLook: { color: plain.config.color?.css ?? null, alpha: plain.config.alpha, luminosity: plain.config.luminosity },
      ordinaryLook: { color: ordinary.config.color?.css ?? null, alpha: ordinary.config.alpha, luminosity: ordinary.config.luminosity },
      levels: { count: [...(plain.levels ?? [])].length, all: flags.onAllLevels(plain) },
      tooltip: doc.object._getTooltipText(), ordinaryTooltip: ordinary.object._getTooltipText(),
      diagnosis: { is: !!diagnosis.isDirectionalSource, segments: diagnosis.source.segments }
    };
  });

  expect(seen.name).toMatch(/\(\d+\)$/);
  expect(seen.plainName).toMatch(/\(\d+\)$/);
  expect(seen.plainName).not.toBe(seen.name);
  expect(seen.sourceClass).toBe('DirectionalLightSource');
  expect(seen.lightType).toBe('directional');
  expect(seen.sizeUnit).toBe('deg');
  expect(seen.coreClassKept, "core's light source class is left in place").toBe(true);
  expect(seen.flags).toEqual({ altitude: 60, orbit: 'off' });
  expect(seen.source).toEqual({ north: true, centred: true, angle: 360, flat: true, covers: true });
  expect(seen.wholeScene, 'with Soft Shadows on, the shape is the scene and the mask carries the shadow').toBe(true);
  expect(seen.shadow, 'rotation 0 travels south: tokens see no light south of the wall').toEqual({ south: false, north: true, beside: true });
  expect(seen.hard, 'Soft Shadows off for the light: its shape is shaded south of the wall').toEqual({ south: false, north: true, beside: true });
  expect(seen.spec.hull && seen.spec.skipBounds && seen.spec.centred && seen.spec.farNorth).toBe(true);
  expect(seen.spec.detect).toBe('hard');
  expect(seen.spec.rect).toEqual(seen.spec.sceneRect);
  expect(seen.potential).toBeNull();
  expect(seen.plainLook, "no colour given: core's defaults, as a new ordinary light").toEqual(seen.ordinaryLook);
  expect(seen.levels).toEqual({ count: 0, all: true });
  expect(seen.tooltip).toBe('60°');
  expect(seen.ordinaryTooltip).not.toMatch(/°$/);
  expect(seen.diagnosis).toEqual({ is: true, segments: 1 });
});

test('turning a directional light turns its shadow and its icon', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, icon, inside, descriptor } = e2e;
    const reach = (light) => descriptor.describeLight(light.lightSource).reach;
    const doc = await api.create({ rotation: 0, altitude: 60 });
    await e2e.frames();
    const light = doc.object, rect = canvas.dimensions.sceneRect;
    const out = {};
    await doc.update({ rotation: 180 });
    await e2e.frames();
    out.at180 = { north: inside(reach(light), 500, 300), south: inside(reach(light), 500, 700), icon: icon.iconOf(light).rotation };
    await doc.update({ rotation: 90 });
    await e2e.frames();
    const ic = icon.iconOf(light);
    out.at90 = { fromEast: light.lightSource.data.x > rect.x + rect.width * 0.75, icon: ic.rotation, alpha: ic.alpha, picture: ic.texture.baseTexture.cacheId ?? '', field: light.field.visible, mark: !!icon.markOf(light) };
    return out;
  });

  expect(seen.at180.north).toBe(false);
  expect(seen.at180.south).toBe(true);
  expect(Math.abs(seen.at180.icon - Math.PI)).toBeLessThan(1e-9);
  expect(seen.at90.fromEast).toBe(true);
  expect(Math.abs(seen.at90.icon - Math.PI / 2)).toBeLessThan(1e-9);
  expect(seen.at90.alpha).toBe(0.85);
  expect(seen.at90.picture).toMatch(/light-directional\.webp/);
  expect(seen.at90.field, 'the radius circle is hidden').toBe(false);
  expect(seen.at90.mark, 'the altitude arc is drawn').toBe(true);
});

test('an orbiting light turns with real time and with world time', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, descriptor, dir, id } = e2e;
    const doc = await api.create({ rotation: 0, altitude: 60 });
    await e2e.frames();
    const light = doc.object, shown = () => descriptor.typeState(light, 'directional').rotation;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const out = {};

    await doc.update({ [`flags.${id}.directional.orbit`]: 'realtime', [`flags.${id}.directional.speed`]: 600 });
    out.anchored = Math.abs(dir(doc).epoch - Date.now()) < 2000;
    await wait(1000);
    await e2e.frames();
    // 600 degrees a minute: ten degrees a second.
    out.afterASecond = api.getRotation(doc);
    out.drawnBehind = Math.abs(shown() - api.getRotation(doc));

    const before = api.getRotation(doc);
    await doc.update({ [`flags.${id}.directional.speed`]: 6 });
    out.reanchored = { rotation: Math.abs(doc.rotation - before), epoch: Math.abs(dir(doc).epoch - Date.now()) < 2000 };

    await doc.update({ [`flags.${id}.directional.orbit`]: 'off' });
    await e2e.frames();
    const still = shown();
    await wait(500);
    await e2e.frames();
    out.stopped = Math.abs(shown() - still);

    await doc.update({ rotation: 0, [`flags.${id}.directional.orbit`]: 'worldtime', [`flags.${id}.directional.dayLength`]: 24 });
    await game.time.advance(6 * 3600);
    await wait(300);
    await e2e.frames();
    out.sixHours = shown();
    await game.time.advance(-6 * 3600);
    return out;
  });

  expect(seen.anchored).toBe(true);
  expect(seen.afterASecond).toBeGreaterThan(8);
  expect(seen.afterASecond).toBeLessThan(40);
  expect(seen.drawnBehind, 'the light is drawn where its clock has it').toBeLessThan(3);
  expect(seen.reanchored.rotation, 'a new speed carries on from where the light is').toBeLessThan(3);
  expect(seen.reanchored.epoch).toBe(true);
  expect(seen.stopped).toBe(0);
  expect(Math.abs(seen.sixHours - 90), 'six hours of a 24 hour day is a quarter turn').toBeLessThan(0.5);
});

test('an ordinary light keeps its radius through a turn as a directional light, and the light its altitude', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, icon, dir, id } = e2e;
    const doc = (await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 300, y: 300, config: { dim: 60, bright: 30 } }]))[0];
    await e2e.frames();
    const light = doc.object, out = { unit: canvas.scene.grid.distance };
    await api.makeDirectional(doc, { altitude: 30 });
    await e2e.frames();
    out.directional = { dim: doc.config.dim, bright: doc.config.bright, kept: doc.flags[id].pointRadius, altitude: dir(doc).altitude, source: light.lightSource.constructor.name, mark: !!icon.markOf(light) };
    await api.makeOrdinary(doc);
    await e2e.frames();
    const ic = icon.iconOf(light);
    out.ordinary = { dim: doc.config.dim, bright: doc.config.bright, kept: doc.flags[id].pointRadius ?? null, flag: dir(doc), source: light.lightSource.constructor.name, mark: !!icon.markOf(light), field: light.field.visible, picture: ic?.texture.baseTexture.cacheId ?? '', turn: ic?.rotation };
    await api.makeDirectional(doc);
    out.again = { altitude: dir(doc).altitude, kept: doc.flags[id].directionalKept ?? null };
    return out;
  });

  expect(seen.directional.dim, 'a placeholder radius while directional: two squares').toBe(2 * seen.unit);
  expect(seen.directional.bright).toBe(seen.unit);
  expect(seen.directional.kept).toMatchObject({ dim: 60, bright: 30 });
  expect(seen.directional.altitude).toBe(30);
  expect(seen.directional.source).toBe('DirectionalLightSource');
  expect(seen.directional.mark).toBe(true);
  expect(seen.ordinary).toMatchObject({ dim: 60, bright: 30, kept: null, flag: null, source: 'PointLightSource', mark: false, field: true, turn: 0 });
  expect(seen.ordinary.picture).toMatch(/light-point\.webp/);
  expect(seen.again).toEqual({ altitude: 30, kept: null });
});

test('E and Q raise and lower the altitude, and Ctrl or Shift with the wheel turns the light', async ({ gmPage }) => {
  const centre = await gmPage.evaluate(async () => {
    const { api } = e2e;
    const doc = await api.create({ x: 500, y: 800, rotation: 10, altitude: 60 });
    await e2e.frames();
    canvas.lighting.activate();
    await canvas.pan({ x: 500, y: 500, scale: 0.5 });
    doc.object.control();
    globalThis.e2e.doc = doc;
    const view = canvas.app.view.getBoundingClientRect();
    return { x: view.left + view.width / 2, y: view.top + view.height / 2 };
  });
  const read = () => gmPage.evaluate(async () => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    return { altitude: e2e.dir(e2e.doc).altitude, rotation: e2e.doc.rotation, zoom: canvas.stage.scale.x };
  });

  await gmPage.mouse.move(centre.x, centre.y);
  await gmPage.keyboard.press('e');
  expect((await read()).altitude).toBe(65);
  await gmPage.keyboard.press('q');
  expect((await read()).altitude).toBe(60);

  const capped = await gmPage.evaluate(async () => {
    for (let i = 0; i < 8; i++) {
      e2e.controls.nudgeAltitude([e2e.doc], 5);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const ordinary = (await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 100, y: 100 }]))[0];
    return { altitude: e2e.dir(e2e.doc).altitude, ordinary: e2e.controls.nudgeAltitude([ordinary], 5) };
  });
  expect(capped).toEqual({ altitude: 89, ordinary: false });

  await gmPage.keyboard.down('Control');
  await gmPage.mouse.wheel(0, 100);
  await gmPage.keyboard.up('Control');
  expect((await read()).rotation, 'Ctrl and the wheel: the next 15 degree step').toBe(15);

  await gmPage.keyboard.down('Shift');
  await gmPage.mouse.wheel(0, -100);
  await gmPage.keyboard.up('Shift');
  expect((await read()).rotation, 'Shift and the wheel up: the 45 degree step before').toBe(0);

  const before = await read();
  await gmPage.mouse.wheel(0, -100);
  const after = await read();
  expect(after.rotation, 'the wheel alone is left to the canvas').toBe(0);
  expect(after.zoom).not.toBe(before.zoom);

  await gmPage.evaluate(() => e2e.doc.object.release());
  await gmPage.mouse.move(centre.x + 300, centre.y - 250);
  await gmPage.keyboard.down('Control');
  await gmPage.mouse.wheel(0, 100);
  await gmPage.keyboard.up('Control');
  expect((await read()).rotation, 'nothing selected or under the pointer: left to core').toBe(0);
});

test('tokens see past a low wall and stop at one as tall as the sky', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, descriptor, inside } = e2e;
    const heights = game.modules.get('wall-profile').api;
    const wall = canvas.walls.placeables[0];
    const doc = await api.create({ rotation: 0, altitude: 45 });
    await e2e.frames();
    const reach = async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await e2e.frames();
      const pts = descriptor.describeLight(doc.object.lightSource).reach;
      return { behind: inside(pts, 500, 900), justBehind: inside(pts, 500, 520), north: inside(pts, 500, 300) };
    };
    const out = { tall: await reach() };
    await heights.setWallBounds(0, 12, [wall]);
    out.bounds = heights.getWallBounds(wall);
    out.low = await reach();
    return out;
  });

  expect(seen.tall, 'a wall with no height set reaches the sky').toEqual({ behind: false, justBehind: false, north: true });
  expect(seen.bounds).toMatchObject({ bottom: 0, top: 12 });
  expect(seen.low, "a 12 ft wall's shadow is the mask's: the floor behind it is seen").toEqual({ behind: true, justBehind: true, north: true });
});

test('the whole arrow grabs a directional light, and its resize handle is hidden', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api } = e2e;
    const doc = (await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 300, y: 300, config: { dim: 4, bright: 2 } }]))[0];
    canvas.lighting.activate();
    await e2e.frames();
    const light = doc.object;
    const below = (c) => (c.children ?? []).flatMap((k) => [k, ...below(k)]);
    const handles = () => below(light.controls).map((c) => ({ visible: c.visible !== false, hit: c.hitArea instanceof PIXI.Circle ? 'Circle' : c.hitArea ? 'other' : null, radius: c.hitArea?.radius ?? null }));
    const out = { ordinary: handles() };
    await api.makeDirectional(doc);
    await e2e.frames(6);
    out.directional = handles();
    await api.makeOrdinary(doc);
    await e2e.frames(6);
    out.back = handles();
    return out;
  });

  const grab = seen.directional.filter((h) => h.visible);
  expect(grab.some((h) => h.hit === 'Circle' && h.radius === 60), 'a 60 px circle round the arrow').toBe(true);
  expect(seen.directional.filter((h) => !h.visible).length, 'the resize handle is hidden').toBeGreaterThan(0);
  expect(seen.back.map((h) => h.hit), "an ordinary light has core's own hit areas again").toEqual(seen.ordinary.map((h) => h.hit));
});

test('the altitude arc sits over the icon and under the controls: on a new directional light, a converted one, and after either is moved', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, icon } = e2e;
    // [the arc's place above the icon, the controls' place above the arc]
    const order = (light) => {
      const kids = light.children, mark = kids.indexOf(icon.markOf(light));
      return [mark - kids.indexOf(icon.iconOf(light)), kids.indexOf(light.controls) - mark];
    };
    const made = await api.create({ rotation: 0, altitude: 60 });
    const plain = (await canvas.scene.createEmbeddedDocuments('AmbientLight', [{ x: 300, y: 300, config: { dim: 4, bright: 2 } }]))[0];
    await e2e.frames();
    const out = { plainHasIcon: !!icon.iconOf(plain.object) };
    await api.makeDirectional(plain);
    await e2e.frames();
    out.made = order(made.object);
    out.converted = order(plain.object);
    const light = made.object;
    light.addChild(icon.markOf(light));
    light.addChild(icon.iconOf(light));
    await made.update({ rotation: 45 });
    await e2e.frames();
    out.fromTop = order(light);
    light.addChildAt(icon.markOf(light), 0);
    await made.update({ rotation: 90 });
    await e2e.frames();
    out.fromBottom = order(light);
    return out;
  });

  expect(seen.plainHasIcon, 'an ordinary light has its icon before it is converted').toBe(true);
  expect(seen.made).toEqual([1, 1]);
  expect(seen.converted).toEqual([1, 1]);
  expect(seen.fromTop, 'an arc and icon found above the controls go back under them').toEqual([1, 1]);
  expect(seen.fromBottom, 'an arc found under the icon goes back over it').toEqual([1, 1]);
});

test('an icon picture that was destroyed is loaded again', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const { api, icon } = e2e;
    const doc = await api.create({ rotation: 0, altitude: 60 });
    await e2e.frames();
    const light = doc.object, old = icon.iconOf(light).texture;
    old.destroy(true);
    light.renderFlags.set({ refreshState: true });
    light.applyRenderFlags();
    const now = icon.iconOf(light).texture;
    await e2e.frames(6);
    return { same: now === old, destroyed: now.destroyed, picture: now.baseTexture?.cacheId ?? '' };
  });

  expect(seen.same).toBe(false);
  expect(seen.destroyed).toBe(false);
  expect(seen.picture).toMatch(/light-directional\.webp/);
});
