// Builds the guided-test panel and the Penumbra Test Scenes compendium.
//   npm run checks            compile checks/scenes into packs/check-scenes
//   npm run checks -- --if-stale  compile only when checks/scenes changed since the last time
//   npm run checks -- --scenes  first build the scenes from their macros in a test Foundry, and copy the panel from foundry-test
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENES, compileScenes } from './compile.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FOUNDRY_TEST = process.env.FOUNDRY_TEST ?? join(ROOT, 'node_modules', 'foundry-test');
const MACROS = ['test/scenes/lights-and-shadows-check-macro.js', 'test/scenes/bounce-check-macro.js', 'test/scenes/volumetrics-check-macro.js', 'test/scenes/judgment-calls-check-macro.js', 'test/scenes/roofs-check-macro.js', 'test/scenes/stress-check-macro.js'];
const PACKS = join(ROOT, 'packs');
const PACK = join(PACKS, 'check-scenes');

const foundryTest = (...args) => execFileSync(process.execPath, [join(FOUNDRY_TEST, 'cli', 'foundry-test.js'), ...args], { cwd: ROOT, stdio: 'inherit' });

const packIsCurrent = () => existsSync(PACK) && readdirSync(SCENES).every((f) => statSync(join(SCENES, f)).mtimeMs < statSync(PACK).mtimeMs);

if (process.argv.includes('--scenes')) {
  // The panel first: Foundry refuses a module whose manifest names a missing file.
  foundryTest('panel', '--out', 'checks/panel');
  foundryTest('export', ...MACROS, '--out', 'checks/scenes');
}

// A desktop Foundry may have the pack open, so leave it alone unless it is out of date.
if (process.argv.includes('--if-stale') && packIsCurrent()) process.exit();

// Compiled into a fresh directory and swapped in: the compiler opens its destination to clear it, and a pack that a
// Foundry session left mid-write makes that fail.
const staging = join(PACKS, '.staging');
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
await compileScenes(join(staging, 'check-scenes'), { log: true });
rmSync(PACK, { recursive: true, force: true });
renameSync(join(staging, 'check-scenes'), PACK);
rmSync(staging, { recursive: true });
