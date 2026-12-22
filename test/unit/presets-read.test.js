import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const listing = { '': { dirs: ['modules', 'worlds'], files: [] } };
let browsed;

beforeEach(() => {
  browsed = [];
  globalThis.game = { user: { can: () => true }, i18n: { localize: (k) => k, format: (k) => k } };
  globalThis.foundry = {
    applications: {
      apps: {
        FilePicker: {
          implementation: {
            browse: async (source, target) => {
              browsed.push(target);
              if (!listing[target]) throw new Error(`Directory ${target} does not exist or is not accessible in this storage location`);
              return listing[target];
            },
          },
        },
      },
    },
  };
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ presets: [{ name: 'Mine' }, { nope: 1 }] }) }));
  vi.spyOn(console, 'error');
});

afterEach(() => {
  delete listing['penumbra-presets'];
  listing[''].dirs = ['modules', 'worlds'];
  vi.restoreAllMocks();
});

const load = async () => (await import('../../scripts/ui/light-sheet/presets.js')).userPresets({ fresh: true });

test('a world with no presets folder has no presets of its own, and nothing is reported', async () => {
  expect(await load()).toEqual([]);
  expect(browsed).toEqual(['']);
  expect(fetch).not.toHaveBeenCalled();
  expect(console.error).not.toHaveBeenCalled();
});

test('a presets folder without the file has no presets either', async () => {
  listing[''].dirs.push('penumbra-presets');
  listing['penumbra-presets'] = { dirs: [], files: ['penumbra-presets/other.json'] };
  expect(await load()).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

test('the presets file is read, keeping only named presets', async () => {
  listing[''].dirs.push('penumbra-presets');
  listing['penumbra-presets'] = { dirs: [], files: ['penumbra-presets/presets.json'] };
  expect(await load()).toEqual([{ name: 'Mine' }]);
});
