import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

function makeTicker() {
  const callbacks = [];
  return {
    callbacks,
    add: (fn, context, priority = 0) => { callbacks.push({ fn, priority }); },
    frame() { for (const { fn } of [...callbacks].sort((a, b) => b.priority - a.priority)) fn(); }
  };
}

const shared = makeTicker(), canvasTicker = makeTicker();
const once = {};
globalThis.Hooks = { once: (name, fn) => { (once[name] ??= []).push(fn); }, on() {} };
globalThis.PIXI = { Ticker: { shared } };
globalThis.canvas = { app: null };
const drawCanvas = () => {
  globalThis.canvas.app = { ticker: canvasTicker };
  for (const fn of once.canvasInit?.splice(0) ?? []) fn();
};

const errors = [];
let consoleError;
beforeAll(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 0, 1) });
  consoleError = console.error;
  console.error = (...args) => { errors.push(String(args[0])); };
});
afterAll(() => { vi.useRealTimers(); console.error = consoleError; });
beforeEach(() => { errors.length = 0; });

const { everyFrame, nextFrame, later, frameBudget, frameRate, scheduleReport, measureFrames, frameReading } = await import("../../scripts/host/schedule.js");

const ran = [];
const frame = (ms = 16) => { vi.advanceTimersByTime(ms); ran.length = 0; shared.frame(); canvasTicker.frame(); return [...ran]; };

describe("before Foundry has made the canvas", () => {
  let sweep;
  test("work registered for every frame waits, and nothing reaches a ticker", () => {
    sweep = everyFrame("update", "sweep", () => ran.push("sweep"));
    expect(sweep.running).toBe(false);
    expect(canvasTicker.callbacks).toHaveLength(0);
  });
  test("started, it waits for canvasInit", () => {
    sweep.start();
    expect(sweep.running).toBe(true);
    expect(canvasTicker.callbacks).toHaveLength(0);
    expect(once.canvasInit).toHaveLength(1);
  });
  test("work for the next frame is dropped: there is no frame to wait for", () => {
    nextFrame("early", () => ran.push("early"));
    expect(scheduleReport().once).toEqual([]);
  });
  test("a shared slot goes on PIXI's shared ticker at once", () => {
    everyFrame("sharedFirst", "gobo", () => ran.push("gobo")).start();
    expect(shared.callbacks.map(callback => callback.priority)).toEqual([25]);
  });
  test("canvasInit puts the waiting slot on the canvas ticker, and the work runs in the next frame", () => {
    drawCanvas();
    expect(canvasTicker.callbacks.map(callback => callback.priority)).toEqual([0]);
    expect(frame()).toEqual(["gobo", "sweep"]);
  });
});

describe("work in every frame", () => {
  let air, masks, exposure;
  test("each slot takes one ticker callback at its own priority, whatever the work in it", () => {
    air = everyFrame("update", "air", () => ran.push("air"));
    masks = everyFrame("draw", "masks", () => ran.push("masks"));
    exposure = everyFrame("draw", "exposure", () => ran.push("exposure"));
    everyFrame("sharedLast", "dragCopies", () => ran.push("dragCopies")).start();
    for (const task of [air, masks, exposure]) task.start();
    expect(canvasTicker.callbacks.map(callback => callback.priority)).toEqual([0, -24]);
    expect(shared.callbacks.map(callback => callback.priority)).toEqual([25, -24]);
  });
  test("a frame runs the slots by priority and, within a slot, the work in the order it registered", () => {
    exposure.stop(); masks.stop();
    exposure.start(); masks.start();
    expect(frame()).toEqual(["gobo", "dragCopies", "sweep", "air", "masks", "exposure"]);
  });
  test("stopped work is skipped and keeps its place for when it starts again", () => {
    masks.stop();
    expect(frame()).toEqual(["gobo", "dragCopies", "sweep", "air", "exposure"]);
    masks.start();
    expect(frame()).toEqual(["gobo", "dragCopies", "sweep", "air", "masks", "exposure"]);
  });
  test("work that stops itself during a frame runs no more", () => {
    const self = everyFrame("update", "self", () => { ran.push("self"); self.stop(); });
    self.start();
    expect(frame()).toContain("self");
    expect(frame()).not.toContain("self");
  });
  test("work that throws is reported once with its id, the rest of the frame runs, and it runs again next frame", () => {
    const broken = everyFrame("update", "broken", () => { ran.push("broken"); throw new Error("boom"); });
    broken.start();
    expect(frame()).toEqual(["gobo", "dragCopies", "sweep", "air", "broken", "masks", "exposure"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("broken failed in a frame");
    expect(frame()).toContain("broken");
    expect(errors).toHaveLength(1);
    broken.stop();
  });
  test("a second registration under one id, an unknown slot and a missing function are refused", () => {
    expect(() => everyFrame("draw", "air", () => {})).toThrow('"air" is already registered');
    expect(() => everyFrame("render", "other", () => {})).toThrow('"render" is no slot');
    expect(() => everyFrame("draw", "empty")).toThrow('"empty" gave no function');
  });
});

describe("work for the next frame", () => {
  test("it runs in the next frame's update slot, after the work of every frame, and no frame after", () => {
    nextFrame("overlay", () => ran.push("overlay"));
    expect(scheduleReport().once).toEqual(["overlay"]);
    expect(frame()).toEqual(["gobo", "dragCopies", "sweep", "air", "overlay", "masks", "exposure"]);
    expect(frame()).not.toContain("overlay");
  });
  test("a second request under the same id before the frame is dropped", () => {
    nextFrame("overlay", () => ran.push("first"));
    nextFrame("overlay", () => ran.push("second"));
    expect(frame().filter(id => id === "first" || id === "second")).toEqual(["first"]);
  });
  test("work asked for by work of the same frame runs in that frame", () => {
    nextFrame("reaim", () => { ran.push("reaim"); nextFrame("overlay", () => ran.push("overlay")); });
    expect(frame().filter(id => id === "reaim" || id === "overlay")).toEqual(["reaim", "overlay"]);
  });
  test("work that throws is reported and the work after it runs", () => {
    nextFrame("broken overlay", () => { throw new Error("boom"); });
    nextFrame("overlay", () => ran.push("overlay"));
    expect(frame()).toContain("overlay");
    expect(errors).toHaveLength(1);
  });
  test("work that asks for itself each time is cut off, reported, and left for the next frame", () => {
    let runs = 0, stopped = false;
    const again = () => { runs++; if (!stopped) nextFrame("again", again); };
    nextFrame("again", again);
    frame();
    expect(runs).toBe(1000);
    expect(errors[0]).toContain("kept asking for itself (again)");
    expect(scheduleReport().once).toEqual(["again"]);
    stopped = true;
    frame();
    expect(runs).toBe(1001);
    expect(scheduleReport().once).toEqual([]);
  });
});

describe("work after a delay", () => {
  test("it runs at the start of the first frame that begins once the delay has passed", () => {
    const refit = later("refit", 100, () => ran.push("refit"));
    expect(refit.pending).toBe(true);
    expect(canvasTicker.callbacks.map(callback => callback.priority)).toEqual([0, -24, 25]);
    for (let elapsed = 16; elapsed < 100; elapsed += 16) expect(frame()).not.toContain("refit");
    expect(frame()[2]).toBe("refit");
    expect(refit.pending).toBe(false);
    expect(frame()).not.toContain("refit");
  });
  test("a delay of nothing still waits for a frame", () => {
    later("plan", 0, () => ran.push("plan"));
    expect(ran).not.toContain("plan");
    expect(frame(0)).toContain("plan");
  });
  test("cancelled, it never runs", () => {
    const plan = later("plan", 50, () => ran.push("plan"));
    plan.cancel();
    expect(plan.pending).toBe(false);
    expect(frame(100)).not.toContain("plan");
  });
  test("several that come due in one frame run in the order of their deadlines", () => {
    later("second", 30, () => ran.push("second"));
    later("first", 10, () => ran.push("first"));
    expect(frame(100).slice(2, 4)).toEqual(["first", "second"]);
  });
  test("work that cancels another due in the same frame stops it", () => {
    let other;
    later("canceller", 10, () => { ran.push("canceller"); other.cancel(); });
    other = later("other", 20, () => ran.push("other"));
    const order = frame(100);
    expect(order).toContain("canceller");
    expect(order).not.toContain("other");
  });
  test("work that asks for more delayed work leaves it for a later frame", () => {
    later("outer", 10, () => { ran.push("outer"); later("inner", 0, () => ran.push("inner")); });
    expect(frame(20).filter(id => id === "outer" || id === "inner")).toEqual(["outer"]);
    expect(frame()).toContain("inner");
  });
  test("work that throws is reported and the rest of the frame runs", () => {
    later("late failure", 0, () => { throw new Error("boom"); });
    expect(frame()).toEqual(["gobo", "dragCopies", "sweep", "air", "masks", "exposure"]);
    expect(errors[0]).toContain("late failure failed in a frame");
  });
});

describe("frame budgets and the report", () => {
  test("the mask budget is spent after 6 ms", () => {
    const spent = frameBudget("maskDraws");
    vi.advanceTimersByTime(6);
    expect(spent()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(spent()).toBe(true);
  });
  test("an unknown budget is refused", () => {
    expect(() => frameBudget("everything")).toThrow('"everything" is no frame budget');
  });
  test("the frame rate is the canvas ticker's, and 0 with no canvas", () => {
    canvasTicker.FPS = 58.6;
    expect(frameRate()).toBe(58.6);
    const app = canvas.app;
    canvas.app = null;
    expect(frameRate()).toBe(0);
    canvas.app = app;
  });
  test("the report lists every slot's work, what waits for the next frame and what waits for a delay", () => {
    nextFrame("overlay", () => {});
    const refit = later("refit", 100, () => {});
    const { slots, once: waiting, delayed } = scheduleReport();
    expect(Object.fromEntries(Object.entries(slots).map(([name, slot]) => [name, `${slot.ticker} ${slot.priority}: ${slot.tasks.filter(task => task.running).map(task => task.id).join(", ")}`]))).toEqual({
      sharedFirst: "shared 25: gobo",
      sharedLast: "shared -24: dragCopies",
      early: "canvas 25: ",
      update: "canvas 0: sweep, air",
      draw: "canvas -24: masks, exposure"
    });
    expect(waiting).toEqual(["overlay"]);
    expect(delayed).toEqual([{ id: "refit", inMs: 100 }]);
    refit.cancel();
  });
});

describe("measuring", () => {
  let slow;
  test("nothing is read while nothing measures", () => {
    expect(frameReading()).toBeNull();
  });
  test("a reading gives the interval between frames and each piece of work's script time", () => {
    slow = everyFrame("update", "slow", () => { vi.advanceTimersByTime(3); });
    slow.start();
    measureFrames(true);
    frame(); frame(); frame();
    nextFrame("spike", () => { ran.push("spike"); vi.advanceTimersByTime(2); });
    frame();
    const reading = frameReading();
    expect(reading.frames).toBe(3);
    expect(reading.interval).toEqual({ mean: 19, p95: 19, worst: 19 });
    const work = Object.fromEntries(reading.work.map(entry => [entry.id, entry]));
    expect(work.slow).toEqual({ id: "slow", slot: "update", msPerFrame: 4, msPerRun: 3, worst: 3, runs: 4 });
    expect(work.spike).toEqual({ id: "spike", slot: null, msPerFrame: 2 / 3, msPerRun: 2, worst: 2, runs: 1 });
    expect(work.air).toMatchObject({ slot: "update", msPerFrame: 0, runs: 4 });
  });
  test("a reading starts afresh, and the next interval still runs from the last frame", () => {
    frame();
    const reading = frameReading();
    expect(reading.frames).toBe(1);
    expect(reading.interval.mean).toBe(16 + 3 + 2);
    expect(reading.work.find(entry => entry.id === "slow").runs).toBe(1);
    expect(reading.work.some(entry => entry.id === "spike")).toBe(false);
  });
  test("a reading with no frame in it has no interval", () => {
    expect(frameReading()).toMatchObject({ frames: 0, interval: null, work: [] });
  });
  test("delayed work is timed under its id", () => {
    later("plan", 0, () => { vi.advanceTimersByTime(5); });
    frame();
    expect(frameReading().work.find(entry => entry.id === "plan")).toMatchObject({ slot: null, msPerRun: 5, runs: 1 });
  });
  test("stopped, nothing is read", () => {
    measureFrames(false);
    frame();
    expect(frameReading()).toBeNull();
    slow.stop();
  });
});
