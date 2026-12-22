import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_walls';
const LAMP = { x: 500, y: 500, z: 4, range: 450 };
const BASE = ['blocks', 'doorShut', 'hang', 'inline', 'limited', 'low', 'over', 'passes', 'plain', 'proximity', 'sd.leaf', 'sd.above'].sort();
const base = ({ more = [], less = [] } = {}) => [...BASE.filter((n) => !less.includes(n)), ...more].sort();

// One wall of each kind the readers tell apart, each on its own row north of a lamp 4 units up. Slow Doors adds the open door's edges.
test.beforeEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([name, lamp]) => {
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    const row = (y) => [300, y, 700, y];
    const S = CONST.WALL_SENSE_TYPES, D = CONST.WALL_DIRECTIONS, heights = (bottom, top) => ({ 'wall-profile': { bottom, top } });
    const wall = (label, c, data = {}, flags = {}) => ({ c, ...data, flags: { e2e: { name: label }, ...flags } });
    const scene = await Scene.create({
      name, width: 1000, height: 1000, padding: 0, grid: { size: 100 }, environment: { darknessLevel: 1 },
      walls: [
        wall('plain', row(460)), wall('low', row(450), {}, heights(0, 2)), wall('hang', row(440), {}, heights(3, null)), wall('over', row(430), {}, heights(5, 8)),
        wall('limited', row(420), { light: S.LIMITED }), wall('window', row(410), { light: S.NONE, sight: S.NONE }),
        wall('proximity', row(400), { light: S.PROXIMITY, threshold: { light: 10 } }), wall('distance', row(390), { light: S.DISTANCE, threshold: { light: 10 } }),
        wall('passes', row(380), { dir: D.LEFT }), wall('blocks', row(370), { dir: D.RIGHT }),
        wall('doorShut', row(360), { door: 1, ds: 0 }), wall('doorOpen', [300, 280, 400, 280], { door: 1, ds: 1 }), wall('inline', [500, 0, 500, 100]), wall('far', [100, 980, 900, 980])
      ],
      lights: [{ x: lamp.x, y: lamp.y, elevation: lamp.z, config: { dim: lamp.range / 100, bright: 2 } }, { x: 850, y: 850, config: { negative: true, dim: 1, bright: 0.5 } }]
    });
    await scene.view();
  }, [SCENE, LAMP]);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name, SCENE);
  await gmPage.waitForFunction(() => ['slow-doors', 'darkness.'].every((start) => [...(canvas.edges?.values() ?? [])].some((e) => String(e.id).startsWith(start))) && canvas.scene.lights.find((l) => !l.config.negative).object.lightSource.shape?.edges?.size > 0);
  await gmPage.evaluate(async () => {
    const at = (path) => import(`/modules/penumbra/scripts/${path}`);
    const [occluders, heights, soft, areas, directional, cut] = await Promise.all([at('host/walls/occluders.js'), at('host/walls/heights.js'), at('effects/soft-shadows/walls.js'), at('effects/bounce/areas.js'), at('light/types/directional/edges.js'), at('light/shape/hard-cut.js')]);
    const byCoords = new Map(canvas.scene.walls.map((w) => [w.c.join(), w.flags.e2e.name]));
    const SD = [['-leafA-lit', 'sd.leaf'], ['-light0', 'sd.above'], ['-leafA', 'sd.piece'], ['-lintel0', 'sd.lintel']];
    const doorEdge = (id) => SD.find(([end]) => id.endsWith(end))?.[1] ?? id;
    const nameOf = (e) => (String(e.id).startsWith('slow-doors') ? doorEdge(e.id) : byCoords.get([e.a.x, e.a.y, e.b.x, e.b.y].join()) ?? e.id);
    const edges = () => [...canvas.edges.values()];
    const edge = (name) => edges().find((e) => nameOf(e) === name);
    globalThis.e2e = {
      occluders, heights, soft, areas, directional, cut, nameOf, edges, edge,
      ids: (options, pool = edges()) => occluders.occluders(pool.filter((e) => !String(e.id).startsWith('darkness.')), options).map((s) => nameOf(s.edge)).sort(),
      dark: (options) => occluders.occluders(edges().filter((e) => String(e.id).startsWith('darkness.')), options).length,
      one: (name, options) => { const s = occluders.occluders([edge(name)], options)[0]; return s && { bottom: String(s.bottom), top: String(s.top), limited: s.limited, oneWay: s.oneWay, role: s.role }; },
      source: () => canvas.scene.lights.find((l) => !l.config.negative).object.lightSource
    };
  });
});

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => {
    if (globalThis.e2eDefault !== undefined) await game.settings.set('wall-profile', 'defaultWallHeight', globalThis.e2eDefault);
    // Foundry fails to tear down a viewed scene that still holds a darkness source.
    await canvas.scene.deleteEmbeddedDocuments('AmbientLight', canvas.scene.lights.map((l) => l.id));
    await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id));
    delete globalThis.e2e; delete globalThis.e2eDefault;
  }, SCENE);
});

test('the wall reader, option by option, on Foundry\'s own edges with Wall Profile\'s heights and Slow Doors\' door edges', async ({ gmPage }) => {
  const seen = await gmPage.evaluate((lamp) => ({
    none: e2e.ids(),
    any: e2e.ids({ senses: 'any' }), normal: e2e.ids({ senses: 'normal' }), every: e2e.ids({ senses: 'every' }),
    darkness: canvas.scene.lights.find((l) => l.config.negative).object.lightSource.active,
    sweep: e2e.ids({ chosenBy: 'sweep' }), dark: [e2e.dark(), e2e.dark({ chosenBy: 'sweep' })], inner: e2e.ids({ bounds: 'inner' }),
    drop: e2e.ids({ oneWay: 'drop' }), from: e2e.ids({ oneWay: { from: lamp } }), toward: [e2e.ids({ oneWay: { toward: 90 } }), e2e.ids({ oneWay: { toward: 270 } })],
    noLight: e2e.ids({ lightEdges: 'none' }), standing: e2e.ids({ lightEdges: 'standing', floor: 0 }), lightOnly: e2e.ids({ lightEdgesOnly: true }),
    coverAny: e2e.ids({ cover: { z: lamp.z, keep: 'any' } }), coverFull: e2e.ids({ cover: { z: lamp.z, keep: 'full' } }), coverPartial: e2e.ids({ cover: { z: lamp.z, keep: 'partial' } }),
    within: e2e.ids({ within: lamp }),
    segments: Object.fromEntries(['plain', 'low', 'hang', 'over', 'limited', 'passes', 'blocks', 'sd.leaf', 'sd.above'].map((n) => [n, e2e.one(n)])),
    flat: e2e.one('low', { heights: false }),
    pieces: [e2e.one('sd.piece', { senses: 'every' }), e2e.one('sd.lintel', { senses: 'every' })],
    openDoor: ['doorOpen', 'doorShut', 'sd.leaf', 'sd.piece'].map((n) => e2e.occluders.isOpenDoor(e2e.edge(n))),
    through: ['passes', 'blocks', 'plain'].map((n) => e2e.occluders.shinesThrough(e2e.edge(n), { from: lamp })),
    bounds: ['innerBounds.top', 'outerBounds.top', 'plain'].map((n) => e2e.occluders.isSceneBound(e2e.edge(n)))
  }), LAMP);

  expect(seen.none, 'no options: the edges that stop light, less bounds, the window, the distance wall and the open door').toEqual(base({ more: ['far'] }));
  expect(seen.any, 'Distance walls count').toEqual(base({ more: ['far', 'distance'] }));
  expect(seen.normal).toEqual(base({ more: ['far'], less: ['limited', 'proximity'] }));
  expect(seen.every, 'the edges as laid out').toEqual(base({ more: ['far', 'distance', 'window', 'doorOpen', 'sd.piece', 'sd.lintel'] }));
  expect(seen.sweep).toEqual(seen.none);
  expect(seen.darkness, 'Bounce light reaching a darkness source leaves it on').toBe(true);
  expect(seen.dark[0], "a darkness source's edges count only where Foundry's sweep chose them").toBe(0);
  expect(seen.dark[1]).toBeGreaterThan(0);
  expect(seen.inner, "Foundry's scene bounds carry no light sense, so asking for the inner bounds adds none").toEqual(seen.none);
  expect(seen.drop).toEqual(base({ more: ['far'], less: ['passes', 'blocks'] }));
  expect(seen.from, 'the one the lamp shines through is left out').toEqual(base({ more: ['far'], less: ['passes'] }));
  expect(seen.toward[0], 'light from the south, as the lamp').toEqual(seen.from);
  expect(seen.toward[1], 'light from the north').toEqual(base({ more: ['far'], less: ['blocks'] }));
  expect(seen.noLight).toEqual(base({ more: ['far'], less: ['sd.leaf', 'sd.above'] }));
  expect(seen.standing, 'the door leaf stands on the floor; the wall above the doorway does not').toEqual(base({ more: ['far'], less: ['sd.above'] }));
  expect(seen.lightOnly).toEqual(['sd.above', 'sd.leaf']);
  expect(seen.coverAny, 'some of floor to bulb').toEqual(base({ more: ['far'], less: ['over'] }));
  expect(seen.coverPartial).toEqual(['hang', 'low', 'sd.above', 'sd.leaf']);
  expect(seen.coverFull).toEqual(base({ more: ['far'], less: ['over', 'hang', 'low', 'sd.above', 'sd.leaf'] }));
  expect(seen.within, 'nearer than the range').toEqual(BASE);

  expect(seen.segments.plain).toEqual({ bottom: '-Infinity', top: 'Infinity', limited: false, oneWay: 0, role: null });
  expect(seen.segments.low).toMatchObject({ bottom: '0', top: '2' });
  expect(seen.segments.hang).toMatchObject({ bottom: '3', top: 'Infinity' });
  expect(seen.segments.over).toMatchObject({ bottom: '5', top: '8' });
  expect(seen.segments.limited.limited).toBe(true);
  expect([seen.segments.passes.oneWay, seen.segments.blocks.oneWay].sort(), 'each with the side it blocks from').toEqual([-1, 1]);
  expect(seen.segments['sd.leaf']).toMatchObject({ role: 'light', bottom: '0' });
  expect(seen.segments['sd.above'], 'the wall above the doorway starts where the leaf ends').toMatchObject({ role: 'light', bottom: seen.segments['sd.leaf'].top, top: 'Infinity' });
  expect(seen.flat, 'heights false: full height').toMatchObject({ bottom: '-Infinity', top: 'Infinity' });
  expect(seen.pieces.map((p) => p.role)).toEqual(['piece', 'lintel']);
  expect(seen.pieces[1].bottom, 'the lintel starts where the piece ends').toBe(seen.pieces[0].top);
  expect(seen.openDoor, "the open door's own edge; no edge in its doorway").toEqual([true, false, false, false]);
  expect(seen.through).toEqual([true, false, false]);
  expect(seen.bounds).toEqual([true, true, false]);
});

test('each effect reads the walls by its own rules', async ({ gmPage }) => {
  const seen = await gmPage.evaluate((lamp) => {
    const { soft, areas, directional, cut, nameOf, edges, heights } = e2e;
    const source = e2e.source(), spec = { x: lamp.x, y: lamp.y, range: lamp.range };
    const tall = heights.lightHeights(source), flat = { z: null, floor: 0 };
    const names = (list) => list.map(nameOf).sort();
    const segName = (s) => nameOf({ id: s.id ?? '', a: { x: s.ax, y: s.ay }, b: { x: s.bx, y: s.by } });
    const mask = soft.lightEdges(source, tall, spec), maskFlat = soft.lightEdges(source, flat, spec);
    const segments = soft.edgesToSegments(mask.edges, mask.from, tall, false, source.level);
    const bySeg = Object.fromEntries(segments.map((s) => [segName(s), { weight: s.weight, top: String(s.topA), bottom: String(s.botA) }]));
    const area = areas.areaWalls();
    return {
      tall, swept: names([...source.shape.edges]),
      mask: { from: mask.from, edges: names(mask.edges) }, maskFlat: names(maskFlat.edges), bySeg,
      report: Object.fromEntries(soft.wallReport(source, mask.edges, tall, spec).map((r) => [nameOf(edges().find((e) => e.id === r.id)), r.kind])),
      bounce: names(areas.lightWalls().map((s) => s.edge)),
      area: { walls: area.walls.map(segName).sort(), doors: area.doors.map(segName).sort() },
      directionalSoft: names(directional.collectSegments(null, 90, canvas.edges).segments.map((s) => s.edge)),
      directionalHard: names(directional.collectSegments(null, 90, canvas.edges, { heightEdges: true }).segments.map((s) => s.edge)),
      blockers: names(cut.heightBlockers(edges(), { floor: 0, ...spec }))
    };
  }, LAMP);

  expect(seen.tall).toMatchObject({ z: 4, floor: 0 });
  expect(seen.mask.from).toBe('polygon');
  expect(seen.mask.edges, "Soft Shadows' mask: the sweep's edges, the walls that partly cover the bulb's height, the wall in line, and the door's edges").toEqual(expect.arrayContaining(['plain', 'low', 'hang', 'inline', 'sd.leaf', 'sd.above', 'limited', 'blocks', 'doorShut']));
  expect(seen.mask.edges).not.toEqual(expect.arrayContaining(['over']));
  expect(seen.mask.edges).not.toEqual(expect.arrayContaining(['window']));
  expect(seen.mask.edges).not.toEqual(expect.arrayContaining(['doorOpen']));
  expect(seen.bySeg.plain).toEqual({ weight: 1, top: 'Infinity', bottom: '-Infinity' });
  expect(seen.bySeg.limited.weight).toBe(0.5);
  expect(seen.bySeg.low, 'the bulb is above a low wall: its shadow ends, 200 px up').toEqual({ weight: 1, top: '200', bottom: '-Infinity' });
  expect(seen.bySeg.hang, 'light passes under a hanging wall, 300 px up').toEqual({ weight: 1, top: 'Infinity', bottom: '300' });
  expect(seen.maskFlat, 'a lamp with no height: the raised door edge passes').not.toEqual(expect.arrayContaining(['sd.above']));
  expect(seen.maskFlat).toEqual(expect.arrayContaining(['sd.leaf', 'plain']));
  expect(seen.report).toMatchObject({ plain: 'full top', low: 'finite top', hang: 'full top, hanging', window: 'unused', doorOpen: 'unused' });

  expect(seen.bounce, "Bounce's lit walls: every edge that stops light, at any height").toEqual(base({ more: ['far'] }));
  expect(seen.area.walls, "Bounce's areas are cut at the walls as laid out, the window and both doorways with them").toEqual(expect.arrayContaining(['plain', 'window', 'distance', 'doorShut', 'doorOpen', 'far']));
  expect(seen.area.doors).toEqual(['doorOpen', 'doorShut']);
  expect(seen.directionalSoft, 'a softened directional light from the south: no door edge, no one-way wall it shines through').toEqual(base({ more: ['far'], less: ['passes', 'sd.leaf', 'sd.above'] }));
  expect(seen.directionalHard, 'not softened: the door leaf on the floor joins them').toEqual(base({ more: ['far'], less: ['passes', 'sd.above'] }));
  expect(seen.blockers, 'the hard cut stops at the door leaf').toEqual(['sd.leaf']);
});

test("Wall Profile's Default Wall Height gives a plain wall a top", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    globalThis.e2eDefault = game.settings.get('wall-profile', 'defaultWallHeight');
    const before = e2e.one('plain');
    await game.settings.set('wall-profile', 'defaultWallHeight', 3);
    return { before, after: e2e.one('plain'), low: e2e.one('low'), flat: e2e.one('plain', { heights: false }) };
  });

  expect(seen.before).toMatchObject({ bottom: '-Infinity', top: 'Infinity' });
  expect(seen.after, 'counted from the floor of the level').toMatchObject({ top: '3' });
  expect(seen.low, 'a wall with its own heights keeps them').toMatchObject({ bottom: '0', top: '2' });
  expect(seen.flat).toMatchObject({ bottom: '-Infinity', top: 'Infinity' });
});

test("heights Wall Profile holds for tokens and scenes, and the smallest bulb", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const soft = await import('/modules/penumbra/scripts/effects/soft-shadows/index.js');
    const { eyeAt, lightConfig } = soft._test;
    const token = (name, x, elevation, tokenHeight) => ({ name, x, y: 600, elevation, flags: { 'wall-profile': { tokenHeight } } });
    await canvas.scene.createEmbeddedDocuments('Token', [token('giant', 0, 0, 12), token('flyer', 200, 3, 2), token('small', 400, 0, 0.5)]);
    const eyes = { giant: eyeAt(50, 650, 0.5), flyer: eyeAt(250, 650, 3.5), small: eyeAt(450, 650, 0.25), nobody: eyeAt(900, 650, 0.5), above: eyeAt(50, 650, 40) };

    const lamp = canvas.scene.lights.find((l) => !l.config.negative), bulb = async (value) => {
      await lamp.update({ 'flags.penumbra.shadows.bulb': value });
      const config = lightConfig(lamp.object.lightSource);
      return { on: !!config.on, size: config.size };
    };
    const bulbs = { zero: await bulb(0), small: await bulb(0.05), least: soft.MIN_BULB };

    const withHeights = e2e.one('low');
    await canvas.scene.update({ 'flags.wall-profile.advancedVision': false });
    return { eyes, bulbs, withHeights, without: e2e.one('low') };
  });

  expect(seen.eyes, "a token tested at its middle gives its eye; no token there, or a height out of its span, gives the height asked").toEqual({ giant: 12, flyer: 5, small: 0.5, nobody: 0.5, above: 40 });
  expect(seen.bulbs.zero, 'Bulb Size 0 is the smallest bulb, still soft').toEqual({ on: true, size: seen.bulbs.least });
  expect(seen.bulbs.small.size).toBeGreaterThan(seen.bulbs.zero.size);
  expect(seen.withHeights).toMatchObject({ bottom: '0', top: '2' });
  expect(seen.without, "Advanced Vision off in the scene: every wall is full height").toMatchObject({ bottom: '-Infinity', top: 'Infinity' });
});
