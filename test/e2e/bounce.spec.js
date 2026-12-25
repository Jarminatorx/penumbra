import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_bounce';
const OTHER = '__e2e_penumbra_bounce_empty';
const WORLD = ['bounce.enabled', 'bounce.point', 'bounce.tokens', 'bounce.strength', 'bounce.spread', 'general.lightBlend', 'general.brightnessAt'];

// Room A (x 200–900) and room B (x 900–1600) share a wall with a door at y 600–800. The lamp stands in room A;
// Ann stands in room B's far corner, out of the lamp's direct light even with the door open.
async function openScene(gmPage) {
  await gmPage.waitForFunction(() => !canvas.loading && (canvas.ready || !game.scenes.viewed));
  await gmPage.evaluate(async ([name, keys]) => {
    globalThis.e2eWorld = Object.fromEntries(keys.map((k) => [k, game.settings.get('penumbra', k)]));
    // The lifts and the doubling below are measured with a light at Brightness 0.5 shown in full.
    await game.settings.set('penumbra', 'general.brightnessAt', 1);
    const wall = (c, extra = {}) => ({ c, ...extra });
    const scene = await Scene.create({
      name, width: 2000, height: 1500, padding: 0, grid: { size: 100 }, tokenVision: true,
      environment: { darknessLevel: 1, globalLight: { enabled: false } },
      walls: [
        wall([200, 200, 1600, 200]), wall([1600, 200, 1600, 1200]), wall([1600, 1200, 200, 1200]), wall([200, 1200, 200, 200]),
        wall([900, 200, 900, 600]), wall([900, 800, 900, 1200]), wall([900, 600, 900, 800], { door: 1, ds: 0 })
      ],
      lights: [{ x: 500, y: 700, config: { dim: 10, bright: 5, color: '#ffaa00' } }],
      tokens: [{ name: 'Ann', x: 1150, y: 950, sight: { enabled: true, range: 0 } }]
    });
    await scene.view();
  }, [SCENE, WORLD]);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(async () => {
    const at = (path) => import(`/modules/penumbra/scripts/${path}`);
    const [bounce, scheduling] = await Promise.all([at('effects/bounce/index.js'), at('effects/bounce/scheduling.js')]);
    const st = bounce._simple.simpleState;
    const frames = (n = 3) => new Promise((resolve) => { let left = n; const step = () => (--left > 0 ? requestAnimationFrame(step) : resolve()); requestAnimationFrame(step); });
    const areaAt = (x, y) => st.areas?.[st.ids[Math.floor((y - st.grid.rect.y) / st.grid.cell) * st.grid.w + Math.floor((x - st.grid.rect.x) / st.grid.cell)] - 1] ?? null;
    const settled = () => [...st.shown.values()].every((s) => s.cur === s.target);
    globalThis.e2e = {
      api: game.modules.get('penumbra').api, bounce, scheduling, st, frames, areaAt,
      lamp: canvas.scene.lights.contents[0],
      door: canvas.scene.walls.find((w) => w.door),
      ann: canvas.scene.tokens.contents[0],
      // D: in room B beside the door, clear of the lamp's direct light through it.
      A: [300, 300], B: [1200, 1000], D: [930, 850],
      // Plans now and waits for the lifts to finish easing.
      plan: async () => {
        await frames(2);
        e2e.api.bounce.refresh();
        for (let i = 0; i < 300 && !settled(); i++) await frames(1);
        // A lift that eased out leaves the mesh on the frame after.
        await frames(3);
        return e2e.read();
      },
      read: () => ({
        areas: st.areas?.length ?? null,
        lifts: st.entries.map((e) => ({ light: e.light, room: e.area === areaAt(...e2e.A) ? 'A' : e.area === areaAt(...e2e.B) ? 'B' : 'other', lift: +e.lift.toFixed(4), dim: !!e.dim, tint: !!e.isTint })),
        litA: bounce._simple.simpleLitAt(...e2e.A), litB: bounce._simple.simpleLitAt(...e2e.B), litDoor: bounce._simple.simpleLitAt(...e2e.D),
        foundryB: canvas.effects.testInsideLight({ x: e2e.B[0], y: e2e.B[1] }),
        drawn: !!st.mesh && st.mesh.parent === canvas.effects.illumination.lights,
        last: !!st.mesh && canvas.effects.illumination.lights.children.at(-1) === st.mesh,
        seen: !!st.see && st.see.parent === canvas.visibility.vision.light,
        companion: !!st.companion && st.companion.parent === canvas.effects.illumination.lights
      }),
      liftOf: (key, room) => st.entries.filter((e) => e.light === key && (!room || e.area === areaAt(...e2e[room]))).reduce((sum, e) => sum + e.lift, 0)
    };
  });
}

test.beforeEach(async ({ gmPage }) => { await openScene(gmPage); });

test.afterEach(async ({ gmPage }) => {
  await gmPage.evaluate(async ([names]) => {
    for (const [k, v] of Object.entries(globalThis.e2eWorld ?? {})) if (game.settings.get('penumbra', k) !== v) await game.settings.set('penumbra', k, v);
    delete globalThis.e2e; delete globalThis.e2eWorld;
    await Scene.deleteDocuments(game.scenes.filter((s) => names.includes(s.name)).map((s) => s.id));
  }, [[SCENE, OTHER]]);
});

test("a lamp lifts the shade of its room, drawn last in Foundry's light layer and into its vision", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const planned = await e2e.plan();
    const key = `AmbientLight.${e2e.lamp.id}`;
    const report = e2e.api.bounce.diagnose();
    // A light switched off and on again: its lift starts from nothing and eases up.
    await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'off' });
    await e2e.plan();
    const off = e2e.read();
    // The lift takes 100 ms, which one slow frame can cover: the clock moves 16 ms a frame here.
    const now = performance.now;
    const samples = [];
    let clock = now.call(performance);
    try {
      performance.now = () => clock;
      await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'on' });
      e2e.api.bounce.refresh();
      for (let i = 0; i < 240; i++) {
        const s = [...e2e.st.shown.values()].find((x) => x.entry.light === key);
        if (s) { samples.push(s.cur); if (s.cur === s.target) break; }
        clock += 16;
        await e2e.frames(1);
      }
    } finally { performance.now = now; }
    canvas.effects.illumination.lights.removeChildren();
    await e2e.frames(2);
    return { planned, key, report: report.simple, off, samples, target: e2e.liftOf(key), backIn: e2e.read().last, blend: e2e.st.mesh.blendMode === PIXI.BLEND_MODES.MAX_COLOR };
  });

  expect(seen.planned.areas, 'the two rooms and the ground outside').toBe(3);
  expect(seen.planned.lifts).toEqual([{ light: seen.key, room: 'A', lift: expect.any(Number), dim: true, tint: false }]);
  expect(seen.planned.lifts[0].lift).toBeGreaterThan(0);
  expect(seen.planned).toMatchObject({ drawn: true, last: true, seen: true, litA: true, litB: false });
  expect(seen.blend, 'the brightest light wins').toBe(true);
  expect(seen.report).toMatchObject({ areas: 3, drawn: true, seen: true, walls: { documents: 6, doors: 1 } });
  expect(seen.report.doors).toEqual([{ id: expect.any(String), open: 0 }]);
  expect(seen.report.lifts[0]).toMatchObject({ light: seen.key });
  expect(seen.off.lifts, 'Bounce off for the light').toEqual([]);
  expect(seen.off.drawn).toBe(false);
  expect(seen.samples.some((v) => v > 0 && v < seen.target), 'the lift eases up').toBe(true);
  expect(seen.samples.at(-1)).toBeCloseTo(seen.target, 6);
  expect(seen.backIn, "back in after Foundry empties the layer").toBe(true);
});

test('an open door lets the bounce into the next room, where a token counts as lit unless Dim light is off', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const shut = await e2e.plan();
    await e2e.door.update({ ds: 1 });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const open = await e2e.plan();
    const doors = e2e.api.bounce.diagnose().simple.doors;
    const visibleOpen = e2e.ann.object.visible;
    await e2e.lamp.update({ 'flags.penumbra.bounce.dim': false });
    const noDim = await e2e.plan();
    return { shut, open, doors, visibleOpen, noDim };
  });

  expect(seen.shut.lifts.map((l) => l.room)).toEqual(['A']);
  expect(seen.shut.foundryB, 'shut: no light of any kind reaches her').toBe(false);
  expect(seen.doors).toEqual([{ id: expect.any(String), open: 1 }]);
  expect([...new Set(seen.open.lifts.map((l) => l.room))].sort()).toEqual(['A', 'B']);
  expect(seen.open.lifts.filter((l) => l.light.startsWith('door.')).map((l) => l.room).sort(), 'the door glows into both rooms').toEqual(['A', 'B']);
  expect(seen.open, 'lit by the bounce alone').toMatchObject({ litB: true, foundryB: true, litDoor: true });
  expect(seen.noDim.lifts.map((l) => l.room), 'the look is the same').toEqual(seen.open.lifts.map((l) => l.room));
  expect(seen.noDim.lifts.every((l) => !l.dim)).toBe(true);
  expect(seen.noDim, "the door's glow counts no more than the lamp it comes from").toMatchObject({ litB: false, foundryB: false, litDoor: false, drawn: true, seen: true });
});

test('the world, the scene and the light each decide whether a light bounces and how strongly', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const key = `AmbientLight.${e2e.lamp.id}`, set = (k, v) => game.settings.set('penumbra', k, v);
    const lift = async () => { await e2e.plan(); return +e2e.liftOf(key).toFixed(4); };
    const out = {};
    out.default = await lift();
    await set('bounce.point', false);
    out.worldOff = await lift();
    await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'on' });
    out.lightOn = await lift();
    await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'default' });
    await canvas.scene.update({ 'flags.penumbra.bounce.point': 'on' });
    out.sceneOn = await lift();
    await set('bounce.point', true);
    await canvas.scene.update({ 'flags.penumbra.bounce.point': 'off' });
    out.sceneOff = await lift();
    await canvas.scene.update({ 'flags.penumbra.bounce.point': '' });

    await set('bounce.strength', 1);
    out.worldStrong = await lift();
    await canvas.scene.update({ 'flags.penumbra.bounce.strength': 0.25 });
    out.sceneWeak = await lift();
    await e2e.lamp.update({ 'flags.penumbra.bounce.strength': 1 });
    out.lightStrong = await lift();
    await e2e.lamp.update({ 'flags.penumbra.bounce.strength': 0 });
    out.lightZero = await lift();
    await e2e.lamp.update({ 'flags.penumbra.bounce.-=strength': null });
    await canvas.scene.update({ 'flags.penumbra.bounce.-=strength': null });
    await set('bounce.strength', e2eWorld['bounce.strength']);

    await e2e.lamp.update({ hidden: true });
    out.hidden = await lift();
    await e2e.lamp.update({ hidden: false, 'config.luminosity': 0 });
    out.dark = await lift();
    await e2e.lamp.update({ 'config.luminosity': 1 });
    out.bright = await lift();
    await e2e.lamp.update({ 'config.luminosity': 0.5, 'flags.penumbra.bounce.mode': 'off' });

    const token = `Token.${e2e.ann.id}`;
    await e2e.ann.update({ light: { dim: 4, bright: 2 } });
    await e2e.plan();
    out.tokenOff = e2e.liftOf(token);
    await set('bounce.tokens', true);
    await e2e.plan();
    out.tokenOn = e2e.liftOf(token);
    out.tokenRoom = e2e.read().lifts.map((l) => l.room);
    return out;
  });

  expect(seen.default).toBeGreaterThan(0);
  expect(seen, 'the world switches point lights off; the light or the scene switches them on').toMatchObject({ worldOff: 0, lightOn: seen.default, sceneOn: seen.default, sceneOff: 0 });
  expect(seen.worldStrong).toBeGreaterThan(seen.default);
  expect(seen.sceneWeak, "the scene's Strength stands over the world's").toBeLessThan(seen.default);
  expect(seen.lightStrong, "the light's own stands over both").toBe(seen.worldStrong);
  expect(seen.lightZero).toBe(0);
  expect(seen).toMatchObject({ hidden: 0, dark: 0 });
  expect(seen.bright, 'Brightness scales the bounce, to twice at most').toBeGreaterThan(seen.default);
  expect(seen.bright).toBeLessThanOrEqual(seen.default * 2 + 1e-4);
  expect(seen.tokenOff).toBe(0);
  expect(seen.tokenOn).toBeGreaterThan(0);
  expect(seen.tokenRoom).toEqual(['B']);
});

test("the bounce takes the lamp's colour as Color Intensity shows it, and Spread from the world or the light", async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const key = `AmbientLight.${e2e.lamp.id}`;
    const entry = async () => { await e2e.plan(); const e = e2e.st.entries.find((x) => x.light === key); return { tint: [...e.tint].map((v) => +v.toFixed(2)), spread: +e.spread.toFixed(3) }; };
    const out = {};
    await e2e.lamp.update({ 'config.alpha': 0.5 });
    out.full = await entry();
    await e2e.lamp.update({ 'config.alpha': 0 });
    out.white = await entry();
    await game.settings.set('penumbra', 'bounce.spread', 1);
    out.wide = await entry();
    await e2e.lamp.update({ 'flags.penumbra.bounce.spread': 0 });
    out.own = await entry();
    return out;
  });

  expect(seen.full.tint, '#ffaa00 at full Color Intensity').toEqual([1, 0.67, 0]);
  expect(seen.white.tint, 'Color Intensity 0: white light').toEqual([1, 1, 1]);
  expect(seen.wide.spread).toBeGreaterThan(seen.full.spread);
  expect(seen.own.spread, "the light's own Spread").toBeLessThan(seen.full.spread);
});

test('the plan follows a moved light, and a light made directional, by itself', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const key = `AmbientLight.${e2e.lamp.id}`;
    await e2e.plan();
    const rooms = () => e2e.read().lifts.filter((l) => l.light === key).map((l) => l.room);
    const until = async (test) => { for (let i = 0; i < 300 && !test(); i++) await e2e.frames(1); return test(); };
    await e2e.lamp.update({ x: 1300, y: 700 });
    const moved = await until(() => rooms().join() === 'B');
    await e2e.lamp.update({ x: 500, y: 700 });
    await until(() => rooms().join() === 'A');
    await e2e.api.directional.makeDirectional(e2e.lamp, { altitude: 60 });
    const landed = await until(() => rooms().length > 0 && !rooms().includes('A'));
    return { moved, landed, rooms: rooms().sort(), report: e2e.api.bounce.diagnose().simple.lifts.map((l) => l.light) };
  });

  expect(seen.moved, 'the lift moves to the room the lamp went to').toBe(true);
  expect(seen.landed, 'made directional, it lifts the ground its light lands on: outside the walled rooms').toBe(true);
  expect(seen.rooms).toEqual(['other']);
});

test('a plan asked for sooner replaces one that waits, and a refresh withdraws it', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    await e2e.plan();
    const { schedule, state } = e2e.scheduling;
    const out = {};
    schedule(5000);
    out.slow = state.timerGap;
    schedule(50);
    out.fasterWins = state.timerGap;
    schedule(5000);
    out.slowerLeavesIt = state.timerGap;
    const before = e2e.st.timing;
    await new Promise((resolve) => setTimeout(resolve, 400));
    out.planned = e2e.st.timing !== before && !state.timer;
    schedule(5000);
    e2e.api.bounce.refresh();
    out.withdrawn = !state.timer;
    return out;
  });

  expect(seen).toEqual({ slow: 5000, fasterWins: 50, slowerLeavesIt: 50, planned: true, withdrawn: true });
});

test('a Shadow Tint fills the shade for the look alone, and goes when cleared', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async () => {
    const tint = `tint.AmbientLight.${e2e.lamp.id}`;
    await e2e.lamp.update({ 'flags.penumbra.bounce.mode': 'off', 'flags.penumbra.shadows.tint': '#336699' });
    const tinted = await e2e.plan();
    const entry = e2e.st.entries.find((e) => e.light === tint);
    const hue = entry ? [...entry.tint].map((v) => +v.toFixed(2)) : null;
    await e2e.lamp.update({ 'flags.penumbra.shadows.tint': '' });
    const cleared = await e2e.plan();
    return { tint, tinted, hue, cleared };
  });

  expect(seen.tinted.lifts.length).toBeGreaterThan(0);
  expect(seen.tinted.lifts.every((l) => l.light === seen.tint && l.tint && !l.dim)).toBe(true);
  expect(seen.hue, 'the tint colour, its strongest channel at 1').toEqual([0.33, 0.67, 1]);
  expect(seen.tinted, 'not lit for the rules').toMatchObject({ litA: false, litB: false, drawn: true });
  expect(seen.cleared.lifts).toEqual([]);
  expect(seen.cleared.drawn).toBe(false);
});

test('Lights add up gives the mesh a companion, Bounce switches off and on with no reload, and a new scene starts clean', async ({ gmPage }) => {
  const seen = await gmPage.evaluate(async (other) => {
    const set = (k, v) => game.settings.set('penumbra', k, v);
    const out = {};
    await set('general.lightBlend', 0);
    out.plain = (await e2e.plan()).companion;
    await set('general.lightBlend', 0.5);
    await e2e.frames(3);
    const kids = canvas.effects.illumination.lights.children;
    out.adding = e2e.read().companion && kids.indexOf(e2e.st.companion) === kids.indexOf(e2e.st.mesh) - 1;
    await set('general.lightBlend', 0);
    await e2e.frames(3);
    out.left = e2e.read().companion;

    await set('bounce.enabled', false);
    await e2e.frames(5);
    out.off = { mesh: !!e2e.st.mesh, see: !!e2e.st.see, lifts: e2e.st.entries.length, running: e2e.api.status().features.bounce.active, lit: canvas.effects.testInsideLight({ x: 300, y: 1100 }) };
    await set('bounce.enabled', true);
    for (let i = 0; i < 300 && !e2e.st.mesh; i++) await e2e.frames(1);
    out.on = { ...e2e.read(), running: e2e.api.status().features.bounce.active };

    const empty = await Scene.create({ name: other, width: 1000, height: 1000, padding: 0 });
    await empty.view();
    await new Promise((resolve) => setTimeout(resolve, 800));
    out.empty = { mesh: !!e2e.st.mesh, see: !!e2e.st.see, lifts: e2e.st.entries.length, shown: e2e.st.shown.size };
    return out;
  }, OTHER);

  expect(seen.plain).toBe(false);
  expect(seen.adding, 'the companion sits just before the mesh').toBe(true);
  expect(seen.left).toBe(false);
  expect(seen.off).toMatchObject({ mesh: false, see: false, lifts: 0 });
  expect(seen.on).toMatchObject({ drawn: true, seen: true, litA: true });
  expect(seen.empty).toEqual({ mesh: false, see: false, lifts: 0, shown: 0 });
});
