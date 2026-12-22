import { typeScaffold } from "../scaffold.js";

export const FEATURE = "directional";
export const { key, log, debugging, label: L, registerEnabled, watchDebug } = typeScaffold(FEATURE, "Directional");
