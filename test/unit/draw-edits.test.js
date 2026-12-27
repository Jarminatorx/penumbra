import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const calls = [];
const bounce = { takes: true };
vi.mock('../../scripts/light/gobo/index.js', () => ({ refreshGobo: () => calls.push('gobo') }));
vi.mock('../../scripts/effects/bounce/index.js', () => ({ lookChanged: () => { calls.push('bounce'); return bounce.takes; } }));
vi.mock('../../scripts/host/frame/interaction.js', () => ({ lookOnlyChange: fn => { calls.push('look'); fn(); }, markInteracting: () => calls.push('coarse') }));

const { drawEdits } = await import('../../scripts/ui/light-sheet/draw-edits.js');

let document, tell, end;
beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  bounce.takes = true;
  globalThis.canvas = { perception: { update: flags => calls.push(Object.keys(flags).join(',')) } };
  document = { object: { initializeLightSource: () => calls.push('rebuild'), renderFlags: { set() {} } } };
  end = new AbortController();
  drawEdits({ document, subscribe: listener => { tell = listener; } }, end.signal);
});
afterEach(() => { vi.useRealTimers(); });

const drag = (...names) => tell(names.map(name => ({ name, phase: 'input', origin: 'user' })));

test.each([
  ['flags.penumbra.gobo.scaleX', ['gobo']],
  ['flags.penumbra.bounce.strength', ['bounce']],
  ['flags.penumbra.shadows.tintDim', ['bounce']],
  ['config.alpha', ['look', 'rebuild', 'refreshLighting']],
  ['config.animation.speed', ['look', 'rebuild', 'refreshLighting']],
  ['flags.penumbra.volumes.brightness', ['look', 'rebuild', 'refreshLighting']],
  ['config.negative', ['rebuild', 'initializeLighting,initializeVision,refreshLighting,refreshVision']],
  ['config.dim', ['coarse', 'rebuild', 'refreshLighting,refreshVision']],
  ['flags.penumbra.shadows.bulb', ['coarse', 'rebuild', 'refreshLighting,refreshVision']]
])('a drag of %s draws no more than it must', (name, drawn) => {
  drag(name);
  expect(calls).toEqual(drawn);
});

test('with Bounce off its look is drawn with the light', () => {
  bounce.takes = false;
  drag('flags.penumbra.bounce.strength');
  expect(calls).toEqual(['bounce', 'coarse', 'rebuild', 'refreshLighting,refreshVision']);
});

test('the first step of a drag is drawn at once, and later ones at most every 40 ms', () => {
  for (let i = 0; i < 5; i++) drag('flags.penumbra.gobo.scaleX');
  expect(calls).toEqual(['gobo']);
  vi.advanceTimersByTime(40);
  expect(calls).toEqual(['gobo', 'gobo']);
  vi.advanceTimersByTime(200);
  expect(calls).toHaveLength(2);
});

test('fields that need the same drawing share one', () => {
  drag('config.dim', 'config.bright', 'rotation');
  expect(calls.filter(call => call === 'rebuild')).toHaveLength(1);
});

test('a save and a drag on the canvas are left to Foundry, and an edit taken back is drawn', () => {
  tell([{ name: 'config.dim', phase: 'change', origin: 'user' }, { name: 'x', phase: 'input', origin: 'map' }, { name: 'y', phase: 'change', origin: 'remote' }]);
  expect(calls).toEqual([]);
  tell([{ name: 'config.alpha', phase: 'change', origin: 'rejected' }]);
  expect(calls).toContain('rebuild');
});

test('a step that waits when the window closes is drawn, and no other follows', () => {
  drag('flags.penumbra.gobo.scaleX');
  drag('flags.penumbra.gobo.scaleX');
  end.abort();
  expect(calls).toEqual(['gobo', 'gobo']);
  vi.advanceTimersByTime(200);
  expect(calls).toHaveLength(2);
});

test('a light whose scene nobody views draws nothing', () => {
  document.object = null;
  drag('config.dim');
  expect(calls).toEqual([]);
});
