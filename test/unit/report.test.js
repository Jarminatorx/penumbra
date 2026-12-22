import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { errorOnce, failures, reportError } from "../../scripts/core/report.js";

let logged;
beforeAll(() => { logged = vi.spyOn(console, "error").mockImplementation(() => {}); });
afterAll(() => { logged.mockRestore(); });

test("a failure is logged once for its key and kept for api.status()", () => {
  const before = failures().length;
  const err = new Error("no such wall");
  errorOnce("report.test", "a wall's heights failed", err);
  errorOnce("report.test", "a wall's heights failed", new Error("again"));
  expect(logged).toHaveBeenCalledTimes(1);
  expect(logged).toHaveBeenCalledWith("penumbra | a wall's heights failed", err);
  const kept = failures().slice(before);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatchObject({ key: "report.test", message: "a wall's heights failed" });
  expect(kept[0].error).toContain("no such wall");
  expect(Number.isNaN(Date.parse(kept[0].at))).toBe(false);
});

test("the list handed out is a copy", () => {
  failures()[0].message = "changed";
  expect(failures()[0].message).toBe("a wall's heights failed");
});

test("a failure reported every time is logged every time and kept as one entry with its count", () => {
  logged.mockClear();
  const before = failures().length;
  reportError("a preset couldn't be saved", new Error("disk full"));
  reportError("a preset couldn't be saved", new Error("disk full again"));
  expect(logged).toHaveBeenCalledTimes(2);
  const kept = failures().slice(before);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatchObject({ message: "a preset couldn't be saved", count: 2 });
  expect(kept[0].error).toContain("disk full");
});

test("a repeat under a key is counted", () => {
  errorOnce("report.count", "a mask failed", new Error("one"));
  errorOnce("report.count", "a mask failed", new Error("two"));
  errorOnce("report.count", "a mask failed", new Error("three"));
  expect(failures().find(f => f.key === "report.count").count).toBe(3);
});
