import { beforeAll, describe, expect, test } from 'vitest';
import { FLAGS } from '../../scripts/core/flag-schema.js';
import {
  clearFlag, flagChanged, flagData, flagField, flagPrefix, flagSource, incomingFlag, ownFlags, readFlag, setIncomingFlag, writeFlag,
} from '../../scripts/host/scene/flags.js';

const walk = (object, path) => path.split('.').reduce((at, key) => at?.[key], object);

beforeAll(() => {
  globalThis.foundry = {
    utils: {
      hasProperty: (object, path) => walk(object, path) !== undefined,
      getProperty: (object, path) => (path in object ? object[path] : walk(object, path)),
      setProperty: (object, path, value) => {
        const keys = path.split('.');
        const last = keys.pop();
        keys.reduce((at, key) => (at[key] ??= {}), object)[last] = value;
      },
    },
  };
});

describe('readFlag', () => {
  test('the own value wins over the standalone module\'s', () => {
    const doc = { flags: { penumbra: { spot: { cone: 10 } }, 'penumbra-spot': { spot: { cone: 20 } } } };
    expect(readFlag(doc, FLAGS.spot)).toEqual({ cone: 10 });
  });

  test('a null own value counts as set', () => {
    const doc = { flags: { penumbra: { spot: null }, 'penumbra-spot': { spot: { cone: 20 } } } };
    expect(readFlag(doc, FLAGS.spot)).toBeNull();
  });

  test('the standalone module\'s value fills in under its own key name', () => {
    expect(readFlag({ flags: { 'penumbra-volumes': { volume: { fan: 3 } } } }, FLAGS.volumes)).toEqual({ fan: 3 });
  });

  test('legacy: false reads the own value only', () => {
    expect(readFlag({ flags: { 'penumbra-spot': { spot: { cone: 20 } } } }, FLAGS.spot, { legacy: false })).toBeUndefined();
  });

  test('a document with no flags reads as undefined', () => {
    expect(readFlag({}, FLAGS.gobo)).toBeUndefined();
    expect(readFlag(null, FLAGS.gobo)).toBeUndefined();
  });
});

describe('paths', () => {
  test('flagField names the flag or a field inside it', () => {
    expect(flagField(FLAGS.spot)).toBe('flags.penumbra.spot');
    expect(flagField(FLAGS.spot, 'cone')).toBe('flags.penumbra.spot.cone');
  });

  test('flagPrefix ends with the dot a field name follows', () => {
    expect(flagPrefix(FLAGS.gobo)).toBe('flags.penumbra.gobo.');
    expect(flagPrefix()).toBe('flags.penumbra.');
  });

  test('flagSource is the read a macro makes on a document', () => {
    expect(flagSource(FLAGS.gobo)).toBe('flags.penumbra?.gobo');
    expect(flagSource(FLAGS.gobo, { optional: false })).toBe('flags.penumbra.gobo');
  });
});

describe('whole objects', () => {
  test('ownFlags is the object under flags.penumbra, or an empty one', () => {
    const own = { macro: 'Macro.a' };
    expect(ownFlags({ flags: { penumbra: own } })).toBe(own);
    expect(ownFlags({ flags: {} })).toEqual({});
  });

  test('flagData wraps values for a document\'s flags', () => {
    expect(flagData({ spot: { role: 'target' } })).toEqual({ penumbra: { spot: { role: 'target' } } });
  });
});

describe('writes', () => {
  test('writeFlag and clearFlag name the module and the key', () => {
    const calls = [];
    const doc = { setFlag: (...args) => calls.push(['set', ...args]), unsetFlag: (...args) => calls.push(['unset', ...args]) };
    writeFlag(doc, FLAGS.volumesLook, { fan: 1 });
    clearFlag(doc, FLAGS.volumesLook);
    expect(calls).toEqual([['set', 'penumbra', 'volumesLook', { fan: 1 }], ['unset', 'penumbra', 'volumesLook']]);
  });
});

describe('updates', () => {
  const set = { flags: { penumbra: { bounce: { on: true } } } };
  const removed = { flags: { penumbra: { '-=bounce': null } } };

  test('flagChanged sees a set and a removal', () => {
    expect(flagChanged(set, FLAGS.bounce)).toBe(true);
    expect(flagChanged(removed, FLAGS.bounce)).toBe(true);
    expect(flagChanged(set, FLAGS.gobo)).toBe(false);
  });


  test('incomingFlag reads nested and dotted updates', () => {
    expect(incomingFlag(set, FLAGS.bounce)).toEqual({ on: true });
    expect(incomingFlag({ 'flags.penumbra.bounce': { on: false } }, FLAGS.bounce)).toEqual({ on: false });
  });

  test('setIncomingFlag writes one field into the update', () => {
    const changes = {};
    setIncomingFlag(changes, FLAGS.directional, 'epoch', 7);
    expect(changes).toEqual({ flags: { penumbra: { directional: { epoch: 7 } } } });
  });
});

describe('schema', () => {
  test('each entry is filed under its own key', () => {
    for (const [name, flag] of Object.entries(FLAGS)) expect(flag.key).toBe(name);
  });

  test('defaults cannot be changed in place', () => {
    expect(Object.isFrozen(FLAGS.volumes.defaults.rays)).toBe(true);
  });
});

describe("limits", () => {
  test("a stored number is held within its limits; nothing stored gives the fallback", async () => {
    const { within } = await import("../../scripts/core/flag-schema.js");
    expect([within(7, [0, 5], 1), within(-2, [0, 5], 1), within("2.5", [0, 5], 1), within(0, [0, 5], 1)]).toEqual([5, 0, 2.5, 0]);
    expect([within(undefined, [0, 5], 1), within(null, [0, 5], 1), within("", [0, 5], 1), within("high", [0, 5], 1)]).toEqual([1, 1, 1, 1]);
  });
  test("a directional light's altitude: 45 where none is stored, 1 to 89 otherwise", async () => {
    const { normalAltitude } = await import("../../scripts/core/flag-schema.js");
    expect([undefined, 0, 1, 60, 89, 90, 400].map(normalAltitude)).toEqual([45, 1, 1, 60, 89, 89, 89]);
  });
});
