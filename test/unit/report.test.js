import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { errorOnce, failures } from "../../scripts/core/report.js";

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
