import { MODULE_ID } from "../../core/ids.js";
import { errorOnce } from "../../core/report.js";

// PIXI.UPDATE_PRIORITY. Foundry applies render flags at 23 and 22, perception at 2, and renders at LOW.
const HIGH = 25, NORMAL = 0, LOW = -25;

/*
 * The slots, in the order a frame reaches them. Within a slot, work runs in the order it was registered.
 * - early: delayed work that has come due, ahead of Foundry's render flags and perception, where a timer between
 *   two frames would have run it.
 * - update: after perception. Lights that move, the air, and work asked for once.
 * - draw: just before Foundry renders. A render to a texture inside Foundry's own work would redirect its drawing.
 */
const SLOTS = {
  early: { priority: HIGH, tasks: [], attached: false },
  update: { priority: NORMAL, tasks: [], attached: false },
  draw: { priority: LOW + 1, tasks: [], attached: false },
  // After Foundry's render (LOW): holds no work, and marks the end of a measured frame.
  end: { priority: LOW - 1, tasks: [], attached: false }
};
for (const slot of Object.values(SLOTS)) slot.run = () => { runSlot(slot); };
SLOTS.early.first = runDue;
SLOTS.update.last = runOnce;
SLOTS.end.first = () => { if (measure) recordFrameEnd(); };

/** One frame at 60 fps, ms: what a frame's cost is held against. */
export const FRAME_MS = 1000 / 60;

const delayed = new Set();
const once = new Map();
// One piece of work that asks for itself again each time it runs would hold a frame for ever.
const ONCE_LIMIT = 1000;

/** The share of a frame each kind of budgeted work may take, ms. */
const BUDGET_MS = { maskDraws: 6 };

let waitingForCanvas = false;

/** Puts a slot on its ticker. Before Foundry has made the canvas there is none: the slot goes on when it draws. */
function attach(slot) {
  if (slot.attached) return true;
  const ticker = globalThis.canvas?.app?.ticker;
  if (!ticker) {
    if (!waitingForCanvas) Hooks.once("canvasInit", attachWaiting);
    waitingForCanvas = true;
    return false;
  }
  ticker.add(slot.run, null, slot.priority);
  slot.attached = true;
  return true;
}

function attachWaiting() {
  waitingForCanvas = false;
  for (const slot of Object.values(SLOTS)) if (slot.wanted) attach(slot);
}

function want(slot) {
  slot.wanted = true;
  return attach(slot);
}

// An error that left a ticker callback would stop PIXI's ticker, and the canvas with it.
function guarded(id, fn) {
  const start = measure ? performance.now() : 0;
  try { fn(); }
  catch (err) { errorOnce(`schedule.${id}`, `${id} failed in a frame; the rest of the frame went on`, err); }
  if (measure) recordRun(id, performance.now() - start);
}

// Null while nobody measures, so a frame pays for no clock reads.
let measure = null;
const newMeasure = now => ({ since: now, lastFrame: null, ownMs: 0, intervals: [], costs: [], owns: [], runs: new Map() });

function recordRun(id, ms) {
  let run = measure.runs.get(id);
  if (!run) measure.runs.set(id, run = { ms: 0, runs: 0, worst: 0 });
  run.ms += ms;
  run.runs++;
  run.worst = Math.max(run.worst, ms);
  measure.ownMs += ms;
}

function recordFrame() {
  const now = performance.now();
  if (measure.lastFrame !== null) measure.intervals.push(now - measure.lastFrame);
  measure.lastFrame = now;
  measure.ownMs = 0;
}

// A frame that began before measuring did has no start to count from.
function recordFrameEnd() {
  if (measure.lastFrame === null) return;
  measure.costs.push(performance.now() - measure.lastFrame);
  measure.owns.push(measure.ownMs);
}

/** Starts or stops the timing of each frame and of each piece of work in it. Measuring keeps the early and end slots on the ticker. */
export function measureFrames(on) {
  measure = on ? newMeasure(performance.now()) : null;
  if (on) { want(SLOTS.early); want(SLOTS.end); }
}

function summary(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), n = sorted.length;
  return { mean: sorted.reduce((sum, ms) => sum + ms, 0) / n, p95: sorted[Math.min(n - 1, Math.floor(n * 0.95))], worst: sorted[n - 1] };
}

const slotOf = id => Object.keys(SLOTS).find(name => SLOTS[name].tasks.some(task => task.id === id)) ?? null;

/**
 * What was measured since the last reading, then a fresh start: the time from one frame's start to the next (ms),
 * each frame's cost (from its start to the end of Foundry's render, with the count of frames over FRAME_MS), that cost
 * split into Penumbra's scheduled work (`own`) and everything else (`rest`: Foundry and other modules), and for each piece
 * of work that ran its script time: ms a frame, its worst run and its runs. Cost and script time leave
 * out what the GPU then does with the draw calls; that shows only in the frame interval. Null while nothing measures.
 */
export function frameReading() {
  if (!measure) return null;
  const now = performance.now();
  const { since, intervals, costs, owns, runs } = measure;
  const frames = intervals.length, cost = summary(costs);
  const reading = {
    ms: now - since, frames,
    interval: summary(intervals),
    cost: cost && { ...cost, frames: costs.length, over: costs.filter(ms => ms > FRAME_MS).length },
    own: summary(owns), rest: summary(costs.map((ms, i) => ms - owns[i])),
    work: [...runs].map(([id, run]) => ({ id, slot: slotOf(id), msPerFrame: costs.length ? run.ms / costs.length : null, msPerRun: run.ms / run.runs, worst: run.worst, runs: run.runs }))
  };
  measure = { ...newMeasure(now), lastFrame: measure.lastFrame };
  return reading;
}

function runSlot(slot) {
  if (slot.first) slot.first();
  for (const task of slot.tasks) if (task.running) guarded(task.id, task.fn);
  if (slot.last) slot.last();
}

function runDue() {
  if (measure) recordFrame();
  const now = performance.now();
  const due = [...delayed].filter(work => work.due <= now).sort((a, b) => a.due - b.due);
  for (const work of due) if (delayed.delete(work)) guarded(work.id, work.fn);
}

// Work asked for while this runs joins the same frame, as a callback added to a PIXI ticker during a frame does.
function runOnce() {
  for (let ran = 0; once.size; ran++) {
    if (ran === ONCE_LIMIT) {
      errorOnce("schedule.once", `work asked for once kept asking for itself (${[...once.keys()].join(", ")}); it waits for the next frame`, new Error("once limit"));
      return;
    }
    const [id, fn] = once.entries().next().value;
    once.delete(id);
    guarded(id, fn);
  }
}

/**
 * Registers `fn` to run in every frame, in `slot`, after the work registered there before it. It runs from
 * `start()` until `stop()`. `id` names it in a failure report and in scheduleReport().
 */
export function everyFrame(slotName, id, fn) {
  const slot = SLOTS[slotName];
  if (!slot) throw new Error(`${MODULE_ID} | schedule: "${slotName}" is no slot (${Object.keys(SLOTS).join(", ")})`);
  if (typeof fn !== "function") throw new Error(`${MODULE_ID} | schedule: "${id}" gave no function`);
  if (Object.values(SLOTS).some(other => other.tasks.some(task => task.id === id))) throw new Error(`${MODULE_ID} | schedule: "${id}" is already registered`);
  const task = { id, fn, running: false };
  slot.tasks.push(task);
  return {
    start() { task.running = true; want(slot); },
    stop() { task.running = false; },
    get running() { return task.running; }
  };
}

/**
 * Runs `fn` once in the next frame's update slot. A second request under the same `id` before then is dropped.
 * With no canvas there is no frame to wait for, and nothing is queued.
 */
export function nextFrame(id, fn) {
  if (once.has(id) || !want(SLOTS.update)) return;
  once.set(id, fn);
}

/**
 * Runs `fn` once in the first frame that starts `ms` or more from now. Returns `{ cancel(), pending }`. A hidden
 * window draws no frames, so the work waits until it shows.
 */
export function later(id, ms, fn) {
  const work = { id, fn, due: performance.now() + ms };
  delayed.add(work);
  want(SLOTS.early);
  return {
    cancel() { delayed.delete(work); },
    get pending() { return delayed.has(work); }
  };
}

/** Starts the clock on a frame budget. The function it returns says whether the budget is spent. */
export function frameBudget(name) {
  const ms = BUDGET_MS[name];
  if (ms === undefined) throw new Error(`${MODULE_ID} | schedule: "${name}" is no frame budget (${Object.keys(BUDGET_MS).join(", ")})`);
  const start = performance.now();
  return () => performance.now() - start > ms;
}

/** The canvas's frames per second as PIXI measures them; 0 before there is a canvas. */
export const frameRate = () => globalThis.canvas?.app?.ticker?.FPS ?? 0;

/** Every slot with its priority and work, and what waits to run once or after a delay. */
export function scheduleReport() {
  const now = performance.now();
  return {
    slots: Object.fromEntries(Object.entries(SLOTS).map(([name, slot]) => [name, {
      priority: slot.priority, attached: slot.attached, tasks: slot.tasks.map(task => ({ id: task.id, running: task.running }))
    }])),
    once: [...once.keys()],
    delayed: [...delayed].map(work => ({ id: work.id, inMs: Math.max(0, Math.round(work.due - now)) }))
  };
}
