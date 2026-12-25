import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { findBreaches, growth, readScripts } from '../../tools/dependency-rules.mjs';

const recorded = JSON.parse(readFileSync(new URL('./dependency-breaches.json', import.meta.url), 'utf8'));

describe('scripts/ and the dependency rules of docs/architecture.md', () => {
  // When a step removes breaches, record the shorter list: node tools/dependency-rules.mjs > test/unit/dependency-breaches.json
  test('no breach beyond the recorded list', () => {
    expect(growth(findBreaches(readScripts()), recorded)).toEqual([]);
  });
});

describe('the rule checker', () => {
  const clean = { layers: [], parts: [], coreGlobals: [], rawFlags: {}, wraps: {}, panelKit: [], wallProfile: {}, cycles: [], tickers: {}, renderTextures: {} };
  const breaches = sources => findBreaches({ 'core/maths.js': '', 'host/lifecycle/wrap.js': '', 'ui/panel.js': '', ...sources });

  test('accepts imports that run downward', () => {
    expect(breaches({
      'penumbra.js': 'import "./ui/sheet.js"; import "./effects/bounce/index.js";',
      'ui/sheet.js': 'import { kit } from "./panel.js"; import "../effects/bounce/index.js"; import "../../node_modules/panel-kit/lib/motion.js";',
      'effects/bounce/index.js': 'import "./draw.js"; import "../../light/types/spot/index.js"; export * from "../../core/maths.js";',
      'effects/bounce/draw.js': 'const load = () => import("../../host/lifecycle/wrap.js");',
      'light/types/spot/index.js': 'import "../base.js"; import "../scaffold.js"; import "../../../host/lifecycle/wrap.js";',
      'light/types/base.js': 'import "../../core/maths.js";',
      'light/types/scaffold.js': 'import "../../core/maths.js";',
    })).toEqual(clean);
  });

  test('rule 1: an import from a higher layer', () => {
    expect(breaches({ 'host/render/gpu.js': 'import "../../ui/panel.js";' }).layers).toEqual(['host/render/gpu.js -> ui/panel.js (host -> ui)']);
  });

  test('rule 2: an effect imports an effect, a light type imports a light type', () => {
    expect(breaches({
      'effects/bounce/index.js': 'import "../volumes/index.js"; import "../exposure.js";',
      'effects/volumes/index.js': '',
      'effects/exposure.js': '',
      'light/types/spot/index.js': 'export { x } from "../directional/index.js";',
      'light/types/directional/index.js': '',
      'light/types/base.js': 'import "./spot/index.js";',
    }).parts).toEqual([
      'effects/bounce/index.js -> effects/exposure.js',
      'effects/bounce/index.js -> effects/volumes/index.js',
      'light/types/base.js -> light/types/spot/index.js',
      'light/types/spot/index.js -> light/types/directional/index.js',
    ]);
  });

  test('rule 3: a host global in core/, and none where a local binding carries the name', () => {
    expect(breaches({
      'core/colour.js': 'export const tint = (canvas, n) => canvas.width + Math.max(n, PIXI.VERSION) + game.x; setTimeout(tint, structuredClone(1));',
    }).coreGlobals).toEqual(['core/colour.js uses PIXI', 'core/colour.js uses game']);
  });

  test('rule 4: every form of raw flag access, counted per file', () => {
    expect(breaches({
      'light/gobo.js': [
        'const a = doc.flags[MODULE_ID]?.gobo;',
        'const b = doc?.flags?.penumbra;',
        'doc.update({ flags: { [MODULE_ID]: { gobo: null } } });',
        'doc.getFlag(MODULE_ID, "gobo"); doc.setFlag("penumbra", "gobo", 1);',
        'const c = `flags.${MODULE_ID}.gobo.` + "flags.penumbra.spot";',
      ].join('\n'),
      'host/scene/flags.js': 'export const read = (doc, key) => doc.flags[MODULE_ID]?.[key];',
    }).rawFlags).toEqual({ 'light/gobo.js': 7 });
  });

  test('rule 4: a flag path inside a regular expression, as a literal and as an escaped template', () => {
    expect(breaches({
      'ui/sheet.js': [
        'const look = /^flags\\.penumbra\\.bounce\\.(strength|spread)$/;',
        'const volumes = new RegExp(`^flags\\\\.${MODULE_ID}\\\\.volumes\\\\.`);',
        'const core = /^config\\.(color|alpha)$/;',
      ].join('\n'),
    }).rawFlags).toEqual({ 'ui/sheet.js': 2 });
  });

  test('rule 5: libWrapper and prototype assignment outside host/lifecycle/wrap.js', () => {
    expect(breaches({
      'effects/exposure.js': 'if (globalThis.libWrapper) libWrapper.register(); Mesh.prototype.draw = draw; Object.defineProperty(Mesh.prototype, "x", {});',
      'host/lifecycle/wrap.js': 'libWrapper.register(); Mesh.prototype.draw = draw;',
    }).wraps).toEqual({ 'effects/exposure.js': 4 });
  });

  test('rule 6: the panel kit outside ui/', () => {
    expect(breaches({ 'light/gobo.js': 'import { createKit } from "../../node_modules/panel-kit/components/index.js";' }).panelKit).toEqual(['light/gobo.js -> panel-kit/components/index.js']);
  });

  test('rule 6: fx.js, the kit\'s image maths, is free to every layer', () => {
    expect(breaches({ 'light/gobo.js': 'import * as fx from "../../node_modules/panel-kit/lib/motion.js";' }).panelKit).toEqual([]);
    expect(breaches({ 'host/gpu.js': 'import "../../node_modules/panel-kit/foundry/render.js";', 'light/gobo.js': 'import "../../node_modules/panel-kit/foundry/render.js";' }).panelKit).toEqual(['light/gobo.js -> panel-kit/foundry/render.js']);
  });

  test("rule 7: Wall Profile's id in any file but host/walls/heights.js, counted per file", () => {
    expect(breaches({
      'host/walls/heights.js': 'const api = () => game.modules.get("wall-profile").api; const from = "wall-profile edge";',
      'effects/exposure.js': [
        'const on = game.modules.get("wall-profile")?.active;',
        'const key = `wall-profile.${name}`;',
        'const wallProfile = heights.wallProfile; // wall-profile',
      ].join('\n'),
    }).wallProfile).toEqual({ 'effects/exposure.js': 2 });
  });

  test('rule 8: a cycle, however long', () => {
    expect(breaches({
      'host/a.js': 'import "./b.js";',
      'host/b.js': 'import "./c.js";',
      'host/c.js': 'import "./a.js"; import "./d.js";',
      'host/d.js': '',
    }).cycles).toEqual(['host/a.js <-> host/b.js <-> host/c.js']);
  });

  test('rule 9: a ticker reached in any file but host/frame/schedule.js, counted per file', () => {
    expect(breaches({
      'host/frame/schedule.js': 'canvas.app.ticker.add(run); PIXI.Ticker.shared.add(run);',
      'effects/exposure.js': [
        'canvas.app.ticker.add(tick, null, PIXI.UPDATE_PRIORITY.LOW);',
        'globalThis.PIXI?.Ticker?.shared?.remove(tick);',
        'const ticker = "ticker"; // the ticker',
      ].join('\n'),
    }).tickers).toEqual({ 'effects/exposure.js': 2 });
  });

  test('rule 10: a render texture made in any file but host/render/gpu.js, counted per file', () => {
    expect(breaches({
      'host/render/gpu.js': 'PIXI.RenderTexture.create({ width, height });',
      'effects/volumes.js': [
        'e.rt = PIXI.RenderTexture.create({ width: 16, height: 16 });',
        'renderer.render(mesh, { renderTexture: e.rt });',
      ].join('\n'),
    }).renderTextures).toEqual({ 'effects/volumes.js': 1 });
  });

  test('refuses a file with no layer and an import of no file', () => {
    expect(() => breaches({ 'stray.js': '' })).toThrow(/no layer/);
    expect(() => breaches({ 'host/a.js': 'import "./gone.js";' })).toThrow(/no file under scripts/);
  });

  test('growth reports new entries and larger counts only', () => {
    const known = { ...clean, cycles: ['a.js <-> b.js'], rawFlags: { 'a.js': 3 } };
    expect(growth({ ...clean, rawFlags: { 'a.js': 2 } }, known)).toEqual([]);
    expect(growth({ ...clean, cycles: ['a.js <-> b.js', 'c.js <-> d.js'], rawFlags: { 'a.js': 4, 'b.js': 1 } }, known)).toEqual([
      '4. Raw flags[MODULE_ID] access appears only in host/scene/flags.js. a.js has 4 sites, 3 recorded',
      '4. Raw flags[MODULE_ID] access appears only in host/scene/flags.js. b.js has 1 sites, 0 recorded',
      '8. No import cycles. c.js <-> d.js',
    ]);
  });
});
