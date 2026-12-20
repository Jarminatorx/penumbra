// scripts/core/light-keys.js (moving lights with keys)
import { describe, expect, test } from 'vitest';
import { keyStep, stepPoint, stepDirectional, keyMover, FLUSH_MS } from '../../scripts/core/light-keys.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
// Snapping to a quarter-square lattice offset from the square's middle (fine), as dragging.
const quarter = p => ({ x: 50 + Math.round((p.x - 50) / 25) * 25, y: 50 + Math.round((p.y - 50) / 25) * 25 });

test('a step follows Light snapping (half, quarter, eighth, eighth); Alt a whole square', () => {
  expect(keyStep('core', 100)).toBe(50);
  expect(keyStep('fine', 100)).toBe(25);
  expect(keyStep('finer', 100)).toBe(12.5);
  expect(keyStep('free', 100)).toBe(12.5);
  expect(keyStep('fine', 100, true)).toBe(100);
});

describe('stepPoint', () => {
  test('one press: a quarter square, snapped as a drag (an off-grid light lands on the grid); Alt a whole square; free in whole pixels', () => {
    const a = stepPoint({ x: 150, y: 150 }, [1, 0], { mode: 'fine', size: 100, snap: quarter });
    const b = stepPoint({ x: 137, y: 150 }, [0, 1], { mode: 'fine', size: 100, snap: quarter });
    const c = stepPoint({ x: 150, y: 150 }, [-1, 0], { mode: 'fine', size: 100, alt: true, snap: quarter });
    const d = stepPoint({ x: 10.4, y: 10 }, [1, 1], { mode: 'free', size: 100 });
    expect(a.x).toBe(175);
    expect(a.y).toBe(150);
    expect(b.x).toBe(125);
    expect(b.y).toBe(175);
    expect(c.x).toBe(50);
    expect(d.x).toBe(23);
    expect(d.y).toBe(23);
  });
  test('a snap that would undo the step is ignored', () => {
    const stuck = stepPoint({ x: 50, y: 50 }, [1, 0], { mode: 'finer', size: 100, snap: () => ({ x: 50, y: 50 }) });
    expect(stuck.x).toBe(62.5);
  });
});

test('a directional light: left / right turn it (wrapping), up / down its altitude (1–90; Alt bigger)', () => {
  const r = stepDirectional({ rotation: 2, altitude: 45 }, [-1, 0]);
  const u = stepDirectional({ rotation: 90, altitude: 88 }, [0, -1], true);
  const dn = stepDirectional({ rotation: 90, altitude: 3 }, [0, 1]);
  expect(r.rotation).toBe(357);
  expect(r.altitude).toBe(45);
  expect(u.altitude).toBe(90);
  expect(u.rotation).toBe(90);
  expect(dn.altitude).toBe(1);
});

// The mover: presses gathered, one update for every light; nothing selected or another layer: the key passes on.
describe('keyMover', () => {
  const updates = [];
  let active = true, sel = [];
  const m = keyMover({
    active: () => active, controlled: () => sel,
    isDirectional: d => d.dir, altitudeOf: d => d.alt, rotationOf: d => d.rotation, snapMode: () => 'fine', size: () => 100, snap: quarter,
    flagPath: 'flags.penumbra.directional.altitude', update: u => updates.push(u)
  });

  test('nothing selected: passed on', () => {
    expect(m.press([1, 0])).toBe(false);
  });
  test('not the Lighting layer: passed on', () => {
    sel = [{ id: 'a', x: 150, y: 150 }, { id: 'b', x: 50, y: 50, locked: true }, { id: 's', dir: true, rotation: 10, alt: 40 }];
    active = false;
    expect(m.press([1, 0])).toBe(false);
    active = true;
  });
  test('held: nothing saved at once', () => {
    for (let i = 0; i < 4; i++) m.press([1, 0]);
    m.press([0, -1], true);
    expect(updates).toHaveLength(0);
  });
  test('presses gathered into one update: the light a whole square on and up one (4 quarters, Alt up); the directional light turned 20°, altitude +15; a locked light left', async () => {
    await wait(FLUSH_MS + 40);
    expect(updates).toHaveLength(1);
    const u = updates[0];
    const a = u.find(x => x._id === 'a'), s = u.find(x => x._id === 's');
    expect(u).toHaveLength(2);
    expect(a.x).toBe(250);
    expect(a.y).toBe(50);
    expect(s.rotation).toBe(30);
    expect(s['flags.penumbra.directional.altitude']).toBe(55);
    expect(u.some(x => x._id === 'b')).toBe(false);
  });
});
