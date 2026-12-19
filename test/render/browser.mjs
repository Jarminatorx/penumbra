// Headless Chromium for the render tests: WebGL on SwiftShader, PIXI 7 and ClipperLib served beside the module's own
// files, and the pictures a suite can write for a person to look at.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// pixi.js's "exports" hide its dist folder: find the package folder from its main entry.
const pixiDir = (() => { let d = path.dirname(require.resolve("pixi.js")); while (!fs.existsSync(path.join(d, "dist/pixi.min.js")) && d !== path.dirname(d)) d = path.dirname(d); return d; })();
export const pixiFile = process.env.PIXI_PATH ?? path.join(pixiDir, "dist/pixi.min.js");
// Foundry ships the same ClipperLib build as the clipper-lib package (6.4.2).
export const clipperFile = process.env.CLIPPER_PATH ?? require.resolve("clipper-lib/clipper.js");

/**
 * A page with `pageImport(url)` for the code a test runs in it. Vitest rewrites `import()` in a test file, functions
 * passed to page.evaluate included, so page code that wrote import() would call a helper the page doesn't have.
 */
export async function newPage(browser, options) {
  const page = await browser.newPage(options);
  await page.addInitScript("window.pageImport = url => import(url);");
  return page;
}

export const GL_ARGS = ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
export const launchGL = () => chromium.launch({ args: GL_ARGS });

/** Serves `html` at `base`/, PIXI at /pixi.js, ClipperLib at /clipper.js, and any other path from the repo. */
export async function serve(page, base, html) {
  await page.route(`${base}/**`, route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") return route.fulfill({ body: html, contentType: "text/html" });
    if (url.pathname === "/pixi.js") return route.fulfill({ path: pixiFile, contentType: "text/javascript" });
    if (url.pathname === "/clipper.js") return route.fulfill({ path: clipperFile, contentType: "text/javascript" });
    return route.fulfill({ path: path.join(root, url.pathname), contentType: "text/javascript" });
  });
}

/** Collects console lines and page errors (as `PAGEERROR <message>`). */
export function collectLogs(page) {
  const logs = [];
  page.on("console", m => logs.push(m.text()));
  page.on("pageerror", e => logs.push(`PAGEERROR ${e.message}`));
  return logs;
}

/**
 * Loads `url` until `canvas.app`'s WebGL context is live: Chromium's SwiftShader GPU process sometimes hands out
 * contexts already lost at startup, which leaves every render blank.
 */
export async function gotoLiveGL(page, url, ready = () => window.__ready, isLost = () => canvas.app.renderer.gl.isContextLost()) {
  for (let load = 1; ; load++) {
    await page.goto(url);
    await page.waitForFunction(ready);
    if (!(await page.evaluate(isLost))) return;
    if (load === 3) throw new Error("WebGL context lost at startup on 3 page loads");
  }
}

/** Where to write a picture named `name`: inside $PENUMBRA_SHOTS when it's set, else nowhere (null). */
export function shotPath(name) {
  const dir = process.env.PENUMBRA_SHOTS;
  if (!dir) return null;
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

export function writeDataUrl(file, dataUrl) {
  fs.writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));
}
