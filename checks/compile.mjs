import { fileURLToPath } from 'node:url';
import { compilePack } from '@foundryvtt/foundryvtt-cli';

export const SCENES = fileURLToPath(new URL('scenes', import.meta.url));

/** Compile the test scenes into a new compendium at `dest`. */
export const compileScenes = (dest, options) => compilePack(SCENES, dest, options);
