// Live colour pickers (scripts/ui/live-colors.js) in headless Chromium: a swatch's "input" (picker still open) is
// followed by a "change", throttled while dragging, the last one always sent.
import path from "node:path";
import { beforeAll, expect, test } from "vitest";
import { chromium, newPage, root } from "./browser.mjs";

let r;
beforeAll(async () => {
  const browser = await chromium.launch();
  try {
    const page = await newPage(browser);
    await page.route("http://t/**", route => {
      const url = new URL(route.request().url());
      if (url.pathname === "/") return route.fulfill({ body: "<!doctype html><body></body>", contentType: "text/html" });
      return route.fulfill({ path: path.join(root, url.pathname), contentType: "text/javascript" });
    });
    await page.goto("http://t/");
    r = await page.evaluate(async () => {
      const m = await pageImport("http://t/scripts/ui/live-colors.js");
      m.setOn(true); m.setOn(true);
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
  } finally {
    await browser.close();
  }
});

test("a click in an open picker sends a change at once, once", () => {
  expect(r.first).toEqual(["#ff0000"]);
});

test("dragging is throttled, the last colour always sent; other inputs left alone", () => {
  expect(r.during).toBe(1);
  expect(r.after).toEqual(["#ff0000", "#0000ff"]);
});

test("the setting off: Foundry's own way (no change until the picker closes); on again: live", () => {
  expect(r.off).toBe(0);
  expect(r.back).toBe("#654321");
});
