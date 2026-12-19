import { runLegacy } from '../legacy.js';

runLegacy('unit', [
  ['migration.test.mjs'],
  ['soft-geometry.test.mjs'],
  ['soft-heights.test.mjs'],
  ['spot-geometry.test.mjs'],
  ['spot-mock.test.mjs', 'configure'],
  ['spot-mock.test.mjs', 'layers'],
  ['spot-mock.test.mjs', 'none'],
  ['directional-mock.test.mjs'],
  ['elevated.test.mjs'],
  ['brightness-off.test.mjs'],
  ['motion.test.mjs'],
  ['live.test.mjs'],
  ['follow.test.mjs'],
  ['presets.test.mjs'],
  ['light-keys.test.mjs'],
  ['volume-geometry.test.mjs'],
  ['bounce-mock.test.mjs'],
  ['bounce-simple.test.mjs'],
], { concurrent: true });
