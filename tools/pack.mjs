import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compilePack } from '@foundryvtt/foundryvtt-cli';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACKS = join(ROOT, 'packs');
const { packs = [] } = JSON.parse(readFileSync(join(ROOT, 'module.json'), 'utf8'));

// Compiled into a fresh directory and swapped in: the compiler opens its destination to clear it, and a pack that a
// Foundry session left mid-write makes that fail.
const staging = join(PACKS, '.staging');
for (const { name } of packs) {
  const source = join(PACKS, '_source', name);
  if (!existsSync(source)) throw new Error(`module.json registers the pack "${name}" and packs/_source/${name} is missing`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  await compilePack(source, join(staging, name), { log: true });
  rmSync(join(PACKS, name), { recursive: true, force: true });
  renameSync(join(staging, name), join(PACKS, name));
}
rmSync(staging, { recursive: true, force: true });
