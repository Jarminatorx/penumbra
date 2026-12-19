import { runLegacy } from '../legacy.js';

// bounce-field takes about 150 s on a GitHub runner.
runLegacy('render', [
  ['soft-shader.test.mjs'],
  ['light-blend.test.mjs'],
  ['exposure.test.mjs'],
  ['sealed.test.mjs'],
  ['spot-shader.test.mjs'],
  ['projection.test.mjs'],
  ['gobo.test.mjs'],
  ['gobo-bulb.test.mjs'],
  ['bounce-big.test.mjs'],
  ['soft-pixi.test.mjs'],
  ['light-config.test.mjs'],
  ['live-colors.test.mjs'],
  ['volume-render.mjs'],
  ['volume-walls.test.mjs'],
  ['volume-pixi.test.mjs'],
  ['bounce-field.test.mjs'],
  ['bounce-simple-look.mjs'],
], { timeout: 400_000 });
