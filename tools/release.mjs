// Builds the release zip from an allowlist, then checks the zip holds no test files, no package
// manifests and nothing from node_modules but the panel kit. Usage: node tools/release.mjs [out.zip]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SHIPPED = ['module.json', 'NOTES.md', 'scripts', 'styles', 'icons', 'lang', 'node_modules/panel-kit'];

export function forbidden(entry) {
  if (entry.startsWith('test/') || entry === 'package.json' || entry === 'package-lock.json') return true;
  return entry.startsWith('node_modules/') && !entry.startsWith('node_modules/panel-kit/');
}

function main() {
  const { id, version } = JSON.parse(readFileSync(resolve(ROOT, 'module.json'), 'utf8'));
  const out = resolve(process.argv[2] ?? resolve(ROOT, '..', `${id}-${version}.zip`));
  const missing = SHIPPED.filter((p) => !existsSync(resolve(ROOT, p)));
  if (missing.length) throw new Error(`Missing from the repo: ${missing.join(', ')} (run npm install for the panel kit)`);

  rmSync(out, { force: true });
  execFileSync('zip', ['-qr', out, ...SHIPPED, '-x', '*.DS_Store'], { cwd: ROOT, stdio: 'inherit' });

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
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
