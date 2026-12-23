import { VERSION } from "./version.js";

const SHEET = "guided-test.css";

const isPanelSheet = rule => rule instanceof CSSImportRule && rule.href.split("?")[0].endsWith(`/${SHEET}`);

/**
 * Give the panel this copy's stylesheet and no other. Until 0.12.0 a module's manifest loaded its copy's, so an older
 * panel's rules restyled a newer one.
 */
export function useOwnStylesheet() {
  for (const { sheet } of document.querySelectorAll("style")) {
    for (let i = (sheet?.cssRules.length ?? 0) - 1; i >= 0; i--) if (isPanelSheet(sheet.cssRules[i])) sheet.deleteRule(i);
  }
  const { href } = new URL(`../styles/${SHEET}`, import.meta.url);
  const style = document.createElement("style");
  // Foundry's hot reload finds a stylesheet by an import written this way, relative to the page.
  style.textContent = `@import "${href.replace(new URL(".", document.baseURI).href, "")}?${VERSION}" layer(modules);`;
  document.head.append(style);
}
