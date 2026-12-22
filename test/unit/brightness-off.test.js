// Brightness 0 is no light (0.50.19, scripts/light/look/brightness-off.js): an Ambient Light at Brightness 0 is switched off.
import { beforeAll, describe, expect, test } from 'vitest';
import { fakeHost } from './fake-host.js';

describe('brightness off', () => {
  let offAtZero, feature;
  const host = fakeHost();
  const sourceData = luminosity => ({ luminosity, dim: 100 });
  const doc = (luminosity, config = {}) => ({ config: { luminosity, ...config } });

  beforeAll(async () => {
    ({ offAtZero, feature } = await import('../../scripts/light/look/brightness-off.js'));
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
    const path = 'foundry.canvas.placeables.AmbientLight.prototype._getLightSourceData';
    const off = host.callWrapped(path, { document: doc(0) }, () => sourceData(0));
    const on = host.callWrapped(path, { document: doc(0.3) }, () => sourceData(0.3));
    expect(feature.isActive()).toBe(true);
    expect(off.disabled).toBe(true);
    expect(off.dim).toBe(100);
    expect(on.disabled).toBeFalsy();
  });
});
