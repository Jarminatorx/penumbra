// Brightness 0 is no light (0.50.19, scripts/brightness-off.js): an Ambient Light at Brightness 0 is switched off.
import { beforeAll, describe, expect, test } from 'vitest';

describe('brightness off', () => {
  let offAtZero, feature, host, AmbientLight;
  const doc = (luminosity, config = {}) => ({ config: { luminosity, ...config } });

  beforeAll(async () => {
    AmbientLight = class { _getLightSourceData() { return { luminosity: this.document.config.luminosity, dim: 100 }; } };
    globalThis.foundry = { canvas: { placeables: { AmbientLight } } };
    ({ offAtZero, feature } = await import('../../scripts/brightness-off.js'));
    ({ host } = await import('../../scripts/host/index.js'));
  });

  test('Brightness 0 (or below): off', () => {
    expect(offAtZero(doc(0), { luminosity: 0 })).toBeTruthy();
    expect(offAtZero(doc(-0.2), {})).toBeTruthy();
  });
  test('any Brightness above 0: on', () => {
    expect(offAtZero(doc(0.01), {})).toBeFalsy();
    expect(offAtZero(doc(0.5), {})).toBeFalsy();
  });
  test('a darkness source is never switched off for it', () => {
    expect(offAtZero(doc(0, { negative: true }), {})).toBeFalsy();
    expect(offAtZero({ ...doc(-0.5), isDarknessSource: true }, {})).toBeFalsy();
  });
  test('no Brightness known: left alone', () => {
    expect(offAtZero({ config: {} }, {})).toBeFalsy();
  });
  test("the light's source data: disabled at 0, as it was above", () => {
    feature.init(host);
    const light = Object.assign(new AmbientLight(), { document: doc(0) });
    const off = light._getLightSourceData();
    light.document.config.luminosity = 0.3;
    const on = light._getLightSourceData();
    expect(off.disabled).toBe(true);
    expect(off.dim).toBe(100);
    expect(on.disabled).toBeFalsy();
  });
});
