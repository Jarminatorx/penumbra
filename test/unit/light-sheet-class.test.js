import { beforeEach, describe, expect, test, vi } from 'vitest';
import { SESSION_OPTION } from '../../node_modules/panel-kit/host/index.js';
import { isWindowSave } from '../../scripts/host/scene/light-events.js';

vi.mock('../../scripts/host/scene/lights.js', () => ({ typeInForce: doc => doc.type }));
vi.mock('../../scripts/host/lifecycle/feature.js', () => ({ isRunning: () => state.volumes }));

const state = { volumes: true };
const OURS = 'penumbra.PenumbraLightConfig', CORE = 'core.AmbientLightConfig';

class AmbientLightConfig {
  static PARTS = { tabs: {}, basic: {}, animation: {}, advanced: {}, footer: {} };
  static TABS = { sheet: { tabs: [{ id: 'basic' }, { id: 'animation' }, { id: 'advanced' }], initial: 'basic' } };
  constructor(document) { this.document = document; }
  _configureRenderParts() { return { ...this.constructor.PARTS }; }
  _getTabsConfig(group) { return this.constructor.TABS[group] ?? null; }
}

let sheets, chosen, Sheet, prefer;
beforeEach(async () => {
  sheets = {};
  chosen = {};
  state.volumes = true;
  globalThis.game = { user: { isGM: true }, settings: { get: () => chosen } };
  globalThis.CONFIG = { AmbientLight: { documentClass: class {}, sheetClasses: { base: sheets } } };
  globalThis.foundry = { applications: { sheets: { AmbientLightConfig }, apps: { DocumentSheetConfig: { registerSheet: (_doc, scope, cls) => { Sheet = cls; sheets[`${scope}.${cls.name}`] = { id: `${scope}.${cls.name}`, default: false }; } } } } };
  sheets[CORE] = { id: CORE, default: true };
  const module = await import('../../scripts/ui/light-sheet/sheet.js');
  prefer = module.preferLightSheet;
  module.registerLightSheet();
});

const defaults = () => Object.values(sheets).filter(sheet => sheet.default).map(({ id }) => id);

describe('the sheet that lights open', () => {
  test("Penumbra's takes the place of Foundry's own", () => {
    prefer();
    expect(defaults()).toEqual([OURS]);
  });
  test("another module's default sheet stays", () => {
    sheets['other.Sheet'] = { id: 'other.Sheet', default: true };
    sheets[CORE].default = false;
    prefer();
    expect(defaults()).toEqual(['other.Sheet']);
  });
  test("a GM's choice of Foundry's sheet stays", () => {
    chosen.AmbientLight = { base: CORE };
    prefer();
    expect(defaults()).toEqual([CORE]);
  });
  test('a chosen sheet whose module is gone gives way', () => {
    chosen.AmbientLight = { base: 'gone.Sheet' };
    sheets[CORE].default = false;
    prefer();
    expect(defaults()).toEqual([OURS]);
  });
});

describe("the sheet's own tabs", () => {
  const partsOf = type => Object.keys(new Sheet({ type })._configureRenderParts({}));
  const tabsOf = type => new Sheet({ type })._getTabsConfig('sheet').tabs.map(({ id }) => id);

  test('Volumetrics and Gobo follow Light Animation, and the footer stays last', () => {
    expect(partsOf('point')).toEqual(['tabs', 'basic', 'animation', 'volumes', 'gobo', 'advanced', 'footer']);
    expect(tabsOf('spot')).toEqual(['basic', 'animation', 'volumes', 'gobo', 'advanced']);
  });
  test("a target, and a player's window, have neither", () => {
    expect(tabsOf('target')).toEqual(['basic', 'animation', 'advanced']);
    game.user.isGM = false;
    expect(partsOf('point')).toEqual(['tabs', 'basic', 'animation', 'advanced', 'footer']);
  });
  test('no Volumetrics tab with Volumetrics off', () => {
    state.volumes = false;
    expect(tabsOf('point')).toEqual(['basic', 'animation', 'gobo', 'advanced']);
  });
  test("a part that another module gives Foundry's sheet later shows here too", () => {
    AmbientLightConfig.PARTS.extra = {};
    expect(partsOf('point')).toContain('extra');
    delete AmbientLightConfig.PARTS.extra;
  });
});

test("a save of an open window is known by the kit's own option", () => {
  expect(isWindowSave({ [SESSION_OPTION]: 'a1' })).toBe(true);
  expect(isWindowSave({})).toBe(false);
  expect(isWindowSave(undefined)).toBe(false);
});
