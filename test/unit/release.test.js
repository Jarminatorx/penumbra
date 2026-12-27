import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractPack } from '@foundryvtt/foundryvtt-cli';
import { afterAll, describe, expect, it } from 'vitest';
import { forbidden } from '../../tools/release.mjs';

describe('release zip', () => {
  it('refuses tests, package manifests and node_modules other than the panel kit', () => {
    expect(forbidden('test/unit/a.test.js')).toBe(true);
    expect(forbidden('checks/scenes/penumbra-bounce.json')).toBe(true);
    expect(forbidden('checks/build.mjs')).toBe(true);
    expect(forbidden('packs/.staging/CURRENT')).toBe(true);
    expect(forbidden('checks/panel/scripts/panel.js')).toBe(false);
    expect(forbidden('packs/check-scenes/CURRENT')).toBe(false);
    expect(forbidden('package.json')).toBe(true);
    expect(forbidden('package-lock.json')).toBe(true);
    expect(forbidden('node_modules/pixi.js/dist/pixi.js')).toBe(true);
    expect(forbidden('node_modules/panel-kit/components/index.js')).toBe(false);
    expect(forbidden('scripts/penumbra.js')).toBe(false);
  });

  const dir = mkdtempSync(join(tmpdir(), 'penumbra-release-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('builds a zip with every file the manifest names, the panel kit and the test scenes', async () => {
    const out = join(dir, 'penumbra.zip');
    execFileSync(process.execPath, ['tools/release.mjs', out], { cwd: fileURLToPath(new URL('../..', import.meta.url)) });
    const entries = execFileSync('unzip', ['-Z1', out], { encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(entries).toContain('module.json');
    expect(entries).toContain('scripts/penumbra.js');
    for (const path of ['components/index.js', 'host/index.js', 'session/index.js', 'lib/settings.js', 'foundry/operators.js']) expect(entries).toContain(`node_modules/panel-kit/${path}`);
    expect(entries.filter(forbidden)).toEqual([]);

    const { esmodules, styles, languages, packs } = JSON.parse(execFileSync('unzip', ['-p', out, 'module.json'], { encoding: 'utf8' }));
    expect(entries).toEqual(expect.arrayContaining([...esmodules, ...styles, ...languages.map(({ path }) => path), ...packs.map(({ path }) => `${path}/CURRENT`)]));

    execFileSync('unzip', ['-q', out, 'packs/*', '-d', dir]);
    await extractPack(join(dir, packs[0].path), join(dir, 'scenes'), { log: false });
    const source = fileURLToPath(new URL('../../checks/scenes', import.meta.url));
    expect(readdirSync(join(dir, 'scenes'))).toHaveLength(readdirSync(source).length);
  });
});
