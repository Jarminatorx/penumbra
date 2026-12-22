import { test, expect } from 'foundry-test';

const SCENE = '__e2e_penumbra_readers';
const KINDS = ['point', 'elevated', 'spot', 'directional'];

async function settle(gmPage) {
  await gmPage.waitForFunction(() => globalThis.game?.ready && !canvas.loading && (canvas.ready || !game.scenes.viewed));
}

async function setAndReload(gmPage, values) {
  await gmPage.evaluate(async (values) => {
    for (const [key, value] of Object.entries(values)) await game.settings.set('penumbra', key, value);
  }, values);
  await gmPage.reload();
  await settle(gmPage);
}

async function view(gmPage) {
  await gmPage.evaluate((name) => game.scenes.getName(name).view(), SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && !canvas.loading && canvas.scene?.name === name, SCENE);
  await gmPage.waitForTimeout(1200);
}

// One light of each kind, made while every feature runs.
async function makeLights(gmPage) {
  await settle(gmPage);
  await gmPage.evaluate(async (name) => {
    const light = (kind, x, y, extra = {}) => ({ x, y, config: { dim: 5, bright: 2 }, flags: { e2e: { name: kind }, penumbra: { volumes: { enabled: true } } }, ...extra });
    const scene = await Scene.create({
      name, width: 3000, height: 2000, padding: 0, grid: { size: 100 }, environment: { darknessLevel: 1 },
      walls: [{ c: [1500, 200, 1500, 900] }, { c: [700, 300, 800, 300], door: 1, ds: 1 }],
      lights: [light('point', 600, 500), light('elevated', 600, 1500, { elevation: 4 }), light('spot', 2200, 500), light('directional', 2200, 1500)]
    });
    await scene.view();
  }, SCENE);
  await gmPage.waitForFunction((name) => canvas.ready && canvas.scene?.name === name, SCENE);
  await gmPage.evaluate(async () => {
    const api = game.modules.get('penumbra').api, by = (name) => canvas.scene.lights.find((l) => l.flags.e2e?.name === name);
    await api.spot.makeSpotlight(by('spot'));
    await api.directional.makeDirectional(by('directional'), { altitude: 40 });
  });
  await gmPage.waitForTimeout(1200);
}

async function readLights(gmPage) {
  return gmPage.evaluate(async () => {
    const at = (path) => import(`/modules/penumbra/scripts/${path}`);
    const [descriptor, mask, emitters, lights] = await Promise.all([at('light/descriptor.js'), at('light/shape/mask-service.js'), at('effects/bounce/emitters.js'), at('host/scene/lights.js')]);
    const api = game.modules.get('penumbra').api, service = mask.maskService();
    const out = { lights: {}, status: Object.fromEntries(Object.entries(api.status().features).map(([k, f]) => [k, f.active])), failures: api.status().failures };
    for (const doc of canvas.scene.lights) {
      const source = doc.object.lightSource, d = descriptor.describeLight(source), m = service.maskOf(source);
      out.lights[doc.flags.e2e?.name ?? 'target'] = {
        flagged: lights.lightType(doc), inForce: lights.typeInForce(doc), source: source.constructor.name, emits: source.active, described: d.lightType,
        altitude: d.direction ? Math.round(Object.values(d.direction).at(-1)) : null, beam: d.beam ? Object.keys(d.beam) : null,
        cutBy: d.cutBy, soft: service.isSoft(source), bulb: service.bulbOf(source), mask: m ? m.rect.map((v) => Math.round(v) + 0) : null, wider: d.hardShape !== source.shape,
        shader: source.layers?.illumination?.shader?.constructor.name ?? null,
        air: api.volumes.getVolume(doc)?.enabled ?? null
      };
    }
    out.emitters = Object.fromEntries(emitters.emitters().map((e) => [e.doc.flags.e2e?.name ?? 'target', e.lightType]));
    return out;
  });
}

test.afterEach(async ({ gmPage }) => {
  await gmPage.waitForFunction(() => !canvas.loading);
  await gmPage.evaluate(async (name) => { await Scene.deleteDocuments(game.scenes.filter((s) => s.name === name).map((s) => s.id)); }, SCENE);
});

test('each effect reads a point light, a raised light, a spotlight and a directional light for what it is', async ({ gmPage }) => {
  await makeLights(gmPage);
  const seen = await readLights(gmPage);
  const { point, elevated, spot, directional, target } = seen.lights;

  expect(seen.failures).toEqual([]);
  expect(KINDS.map((k) => seen.lights[k].source)).toEqual(['PointLightSource', 'PointLightSource', 'SpotLightSource', 'DirectionalLightSource']);
  expect(KINDS.map((k) => seen.lights[k].described)).toEqual(['point', 'point', 'spot', 'directional']);
  expect(KINDS.every((k) => seen.lights[k].emits)).toBe(true);
  expect(target, "a spotlight's target emits nothing").toMatchObject({ flagged: 'target', emits: false, soft: false, mask: null, shader: null });
  expect(directional.altitude).toBe(40);
  expect(spot.beam).toEqual(expect.arrayContaining(['target', 'lamp', 'inner', 'outer']));
  expect([point.beam, point.altitude, elevated.beam]).toEqual([null, null, null]);

  expect(KINDS.every((k) => seen.lights[k].soft && seen.lights[k].mask && seen.lights[k].wider), 'each has a mask, and its hard shape kept beside the wider drawn one').toBe(true);
  expect(point.cutBy, "a softened light is left whole: its mask draws the open door's leaf").toBe(0);
  expect(point.bulb, 'a bulb on the floor has no height').toEqual({ px: 25, h: null });
  expect(elevated.bulb, 'four units up').toEqual({ px: 25, h: 400 });
  expect(spot.bulb.h).toBeGreaterThan(0);
  expect(directional.bulb, 'a directional light has an angular size').toEqual({ deg: expect.any(Number) });
  expect(directional.mask.slice(0, 2), "a directional light's mask covers the scene").toEqual([0, 0]);
  expect(directional.mask[2]).toBeGreaterThanOrEqual(3000);

  expect(point.shader).toBe('PenumbraGoboBlendMaskAdaptiveIlluminationShader');
  expect(elevated.shader).toBe(point.shader);
  expect(spot.shader).toBe('PenumbraProjectionGoboSpotBlendMaskAdaptiveIlluminationShader');
  expect(directional.shader).toBe('PenumbraProjectionGoboBlendMaskAdaptiveIlluminationShader');

  expect(seen.emitters, 'Bounce: one emitter per light, by kind').toEqual({ point: 'point', elevated: 'point', spot: 'spot', directional: 'directional' });
  expect(KINDS.every((k) => seen.lights[k].air === true), 'Volumetrics holds each light').toBe(true);
});

test.describe('with a feature switched off for the world', () => {
  test.afterEach(async ({ gmPage }) => {
    await setAndReload(gmPage, { 'softShadows.enabled': true, 'spot.enabled': true, 'directional.enabled': true });
  });

  test('Soft Shadows off: no light has a mask, each keeps its kind, and the other effects read its hard shape', async ({ gmPage }) => {
    await makeLights(gmPage);
    await setAndReload(gmPage, { 'softShadows.enabled': false });
    await view(gmPage);
    const seen = await readLights(gmPage);
    const { point, spot, directional } = seen.lights;

    expect(seen.failures).toEqual([]);
    expect(seen.status).toMatchObject({ softShadows: false, spot: true, directional: true, bounce: true, volumes: true, lightBlend: true, exposure: true });
    expect(KINDS.map((k) => seen.lights[k].source)).toEqual(['PointLightSource', 'PointLightSource', 'SpotLightSource', 'DirectionalLightSource']);
    expect(KINDS.every((k) => !seen.lights[k].soft && seen.lights[k].mask === null && seen.lights[k].bulb === null)).toBe(true);
    expect(point.wider, 'the drawn shape is the hard shape').toBe(false);
    expect(point.cutBy, "with no mask, the lamp's shape is cut at the open door's leaf").toBeGreaterThan(0);
    expect(point.shader).toBe('PenumbraGoboBlendAdaptiveIlluminationShader');
    expect(spot.shader).toBe('PenumbraProjectionGoboSpotBlendAdaptiveIlluminationShader');
    expect(directional.shader).toBe('PenumbraProjectionGoboBlendAdaptiveIlluminationShader');
    expect(seen.emitters).toEqual({ point: 'point', elevated: 'point', spot: 'spot', directional: 'directional' });
  });

  test('Spotlights and Directional lights off: their lights are point lights to every effect', async ({ gmPage }) => {
    await makeLights(gmPage);
    await setAndReload(gmPage, { 'spot.enabled': false, 'directional.enabled': false });
    await view(gmPage);
    const seen = await readLights(gmPage);
    const { spot, directional } = seen.lights;

    expect(seen.failures).toEqual([]);
    expect(seen.status).toMatchObject({ softShadows: true, spot: false, directional: false });
    for (const light of [spot, directional]) {
      expect(light).toMatchObject({ inForce: 'point', source: 'PointLightSource', described: 'point', beam: null, altitude: null, soft: true });
      expect(light.shader).toBe('PenumbraGoboBlendMaskAdaptiveIlluminationShader');
    }
    expect([spot.flagged, directional.flagged], 'the flags stay for when the features come back').toEqual(['spot', 'directional']);
    expect(seen.lights.target, "a spotlight's target still emits nothing").toMatchObject({ flagged: 'target', emits: false });
    expect(seen.emitters).toMatchObject({ point: 'point', elevated: 'point', spot: 'point', directional: 'point' });

    const sheet = await gmPage.evaluate(async () => {
      const doc = canvas.scene.lights.find((l) => l.flags.penumbra?.spot?.role === 'target');
      await doc.sheet.render({ force: true });
      await new Promise((resolve) => setTimeout(resolve, 800));
      const root = doc.sheet.element, shown = (el) => el.getClientRects().length > 0;
      const out = { fields: [...root.querySelectorAll('.form-group [name]')].filter(shown).map((f) => f.name), type: !!root.querySelector('.pn-type') };
      await doc.sheet.close();
      return out;
    });
    expect(sheet.type, 'a target cannot be made another type while Spotlights is off').toBe(false);
    expect(sheet.fields, "a target keeps its target sheet, so nothing overwrites it before Spotlights comes back").toEqual(['name', 'levels', 'x', 'y']);
  });
});
