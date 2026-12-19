// Live colour pickers (scripts/live-colors.js) in headless Chromium: a swatch's "input" (picker still open) is
// followed by a "change", throttled while dragging, the last one always sent.
// Run: node test/render/live-colors.test.mjs
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH ?? "playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.route("http://t/**", route => {
  const url = new URL(route.request().url());
  if (url.pathname === "/") return route.fulfill({ body: "<!doctype html><body></body>", contentType: "text/html" });
  return route.fulfill({ path: path.join(root, url.pathname), contentType: "text/javascript" });
});
await page.goto("http://t/");
const r = await page.evaluate(async () => {
  const m = await import("http://t/scripts/live-colors.js");
  m.init(); m.init();
  const el = document.createElement("input"); el.type = "color"; document.body.append(el);
  const seen = [];
  document.body.addEventListener("change", () => seen.push(el.value));
  const pick = v => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); };
  pick("#ff0000");
  const first = [...seen];
  pick("#00ff00"); pick("#0000ff");   // a drag: throttled
  const during = seen.length;
  await new Promise(r => setTimeout(r, 150));
  const text = document.createElement("input"); text.type = "text"; document.body.append(text);
  text.dispatchEvent(new Event("input", { bubbles: true }));
  const after = [...seen];
  m.setOn(false); pick("#123456"); await new Promise(r => setTimeout(r, 100));
  const off = seen.length - after.length;
  m.setOn(true); pick("#654321");
  return { first, during, after, off, back: seen.at(-1) };
});
await browser.close();
let fails = 0;
const expect = (ok, msg) => { console.log(`${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) fails++; };
expect(JSON.stringify(r.first) === '["#ff0000"]', `a click in an open picker sends a change at once, once (${JSON.stringify(r.first)})`);
expect(r.during === 1 && JSON.stringify(r.after) === '["#ff0000","#0000ff"]', `dragging is throttled, the last colour always sent; other inputs left alone (${JSON.stringify(r)})`);
expect(r.off === 0 && r.back === "#654321", `the setting off: Foundry's own way (no change until the picker closes); on again: live (${r.off}, ${r.back})`);
console.log(fails ? `${fails} FAILED` : "live colour checks passed");
process.exit(fails ? 1 : 0);
