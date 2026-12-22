// Builds the release zip from an allowlist, with the test scenes compiled into a compendium, then checks the zip holds no
// automated tests, no package manifests and nothing from node_modules but the panel kit. Usage: node tools/release.mjs [out.zip]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileScenes } from '../checks/compile.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHIPPED = ['module.json', 'LICENSE', 'README.md', 'CHANGELOG.md', 'NOTES.md', 'scripts', 'styles', 'icons', 'lang', 'node_modules/panel-kit', 'checks/index.js', 'checks/open-tests.js', 'checks/stress.js', 'checks/panel'];
const TEST_SCENES = 'packs/check-scenes';

export function forbidden(entry) {
  if (entry.startsWith('test/') || entry === 'package.json' || entry === 'package-lock.json') return true;
  if (entry.startsWith('checks/')) return !SHIPPED.some((path) => entry === path || entry.startsWith(`${path}/`));
  if (entry.startsWith('packs/')) return !entry.startsWith(`${TEST_SCENES}/`);
  return entry.startsWith('node_modules/') && !entry.startsWith('node_modules/panel-kit/');
}

// Compiled afresh: the pack in the repo is one Foundry may have open, and may have written to.
async function zipTestScenes(out) {
  const dir = mkdtempSync(join(tmpdir(), 'penumbra-packs-'));
  mkdirSync(join(dir, 'packs'));
  await compileScenes(join(dir, TEST_SCENES));
  execFileSync('zip', ['-qr', out, TEST_SCENES], { cwd: dir, stdio: 'inherit' });
  rmSync(dir, { recursive: true });
}

async function main() {
  const { id, version } = JSON.parse(readFileSync(resolve(ROOT, 'module.json'), 'utf8'));
  const out = resolve(process.argv[2] ?? resolve(ROOT, '..', `${id}-${version}.zip`));
  const missing = SHIPPED.filter((p) => !existsSync(resolve(ROOT, p)));
  if (missing.length) throw new Error(`Missing from the repo: ${missing.join(', ')} (run npm install for the panel kit)`);

  rmSync(out, { force: true });
  execFileSync('zip', ['-qr', out, ...SHIPPED, '-x', '*.DS_Store'], { cwd: ROOT, stdio: 'inherit' });
  await zipTestScenes(out);

  const entries = execFileSync('unzip', ['-Z1', out], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const bad = entries.filter(forbidden);
  if (bad.length) {
    rmSync(out);
    throw new Error(`The zip would ship files it must not, so it was removed:\n${bad.join('\n')}`);
  }
  console.log(`${out}: ${id} ${version}, ${entries.length} entries`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
