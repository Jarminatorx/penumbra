import { beforeAll, describe, expect, test } from 'vitest';

describe('brightness off', () => {
  let offAtZero;
  const doc = (luminosity, config = {}) => ({ config: { luminosity, ...config } });

  beforeAll(async () => {
    ({ offAtZero } = await import('../../scripts/light/look/brightness-off.js'));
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
});
