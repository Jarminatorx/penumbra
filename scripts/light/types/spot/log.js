import { makeLogger } from "../../../host/log.js";

let debug = false;

export const { log } = makeLogger("spot", () => debug);
export const debugging = () => debug;
export function setDebug(on) {
  debug = on;
}

export const L = key => game.i18n.localize(`PENUMBRA.Spot.${key}`);
