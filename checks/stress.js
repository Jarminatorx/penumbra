// The Stress test's timed runs. Its checks call run() from a button and show the text it answers.

const KEPT = "penumbra.stress";
const FRAME_MS = 1000 / 60;
const SLIDE_SQUARES = 30;
/** Foundry's own work is done by 20 and -50; these see the whole frame. */
const FIRST = 100, LAST = -100;

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const mean = values => values.reduce((sum, v) => sum + v, 0) / values.length;
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];
const timed = work => { const start = performance.now(); work(); return performance.now() - start; };
const api = () => game.modules.get("penumbra").api;
const marked = (collection, id) => collection.find(doc => doc.flags["guided-test"]?.id === id);
const viewer = () => marked(canvas.scene.tokens, "viewer").object;

/** Draws `count` frames by hand and answers what each cost, ms. Reading a pixel back waits for the graphics card. */
async function drawFrames(count, before = () => {}) {
  const { ticker, renderer: { gl } } = canvas.app, pixel = new Uint8Array(4), times = [];
  // The ticker drops a frame that comes sooner than Foundry's frame cap allows.
  const step = 1000 / (ticker.maxFPS || 60) + 4;
  let clock = Math.max(ticker.lastTime, performance.now());
  ticker.stop();
  try {
    for (let i = 0; i < count; i++) {
      await before(i);
      times.push(timed(() => { ticker.update(clock += step); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); }));
      if (i % 10 === 9) await pause(0);
    }
  } finally { ticker.start(); }
  return times;
}

/** Waits for `count` frames of the browser's own. */
async function waitFrames(count) {
  const { ticker } = canvas.app;
  let left = count;
  const tick = () => { left--; };
  ticker.add(tick, null, LAST);
  try {
    for (let waited = 0; left > 0; waited += 10) {
      if (waited > 20000) throw new Error("Foundry drew no frames for 20 seconds. Keep its window in front while a test runs.");
      await pause(10);
    }
  } finally { ticker.remove(tick); }
}

/** Counts and times every call of `object`'s `method` until `stop()`; of a prototype's, only those `counts` accepts. */
function watchCalls(object, method, counts = () => true) {
  const calls = { count: 0, ms: 0 }, own = Object.getOwnPropertyDescriptor(object, method), real = object[method];
  Object.defineProperty(object, method, { configurable: true, writable: true, value(...args) {
    const start = performance.now();
    try { return real.apply(this, args); }
    finally { if (counts(this)) { calls.count++; calls.ms += performance.now() - start; } }
  } });
  return { calls, stop: () => { if (own) Object.defineProperty(object, method, own); else delete object[method]; } };
}

/** Every rebuild of a placed light: Foundry goes straight to the source, modules mostly through the light. */
const watchLights = () => watchCalls(foundry.canvas.sources.BaseEffectSource.prototype, "initialize", source => source.object?.document?.documentName === "AmbientLight");

/** The time from each frame to the next until `stop()`. */
function watchFrames() {
  const { ticker } = canvas.app, gaps = [];
  let last = null;
  const tick = () => { const now = performance.now(); if (last !== null) gaps.push(now - last); last = now; };
  ticker.add(tick, null, FIRST);
  return { gaps, stop: () => ticker.remove(tick) };
}

async function frames() {
  const { x, y } = canvas.stage.pivot, scale = canvas.stage.scale.x, bounce = canvas.scene.flags.penumbra?.bounce ?? {};
  const kinds = ["directional", "point", "spot"], bounceTo = values => canvas.scene.update(Object.fromEntries(kinds.map((k, i) => [`flags.penumbra.bounce.${k}`, values[i]])));
  await drawFrames(20);
  const rest = mean(await drawFrames(120));
  let pan, plain;
  try { pan = mean(await drawFrames(120, i => canvas.pan({ x: x + Math.abs((i * 16) % 1920 - 960) - 480, y, scale }))); }
  finally { canvas.pan({ x, y, scale }); }
  try {
    await bounceTo(["off", "off", "off"]);
    await waitFrames(30);
    plain = mean(await drawFrames(120));
  } finally { await bounceTo(kinds.map(k => bounce[k] ?? "")); }
  await waitFrames(30);
  return {
    rows: [["frame.rest", "A frame at rest", rest, "ms"], ["frame.pan", "A frame while panning", pan, "ms"], ["frame.plain", "A frame with Bounce off", plain, "ms"]],
    checks: [["A frame at rest leaves room for 60 fps", rest < FRAME_MS]]
  };
}

async function rebuilds() {
  const { lights } = canvas.scene, all = canvas.lighting.placeables;
  const one = id => { const light = marked(lights, id).object; light.initializeLightSource(); return median(Array.from({ length: 9 }, () => timed(() => light.initializeLightSource()))); };
  const sun = one("sun"), lamp = one("lamp1"), spot = one("spot");
  const every = [], plan = [];
  for (let i = 0; i < 5; i++) {
    every.push(timed(() => { for (const light of all) light.initializeLightSource(); }));
    await drawFrames(2);
    plan.push(timed(() => api().bounce.refresh()));
  }
  return {
    rows: [
      ["build.sun", "Directional light rebuilt", sun, "ms"], ["build.lamp", "Lamp rebuilt", lamp, "ms"], ["build.spot", "Spotlight rebuilt", spot, "ms"],
      ["build.every", `All ${all.length} lights rebuilt`, median(every), "ms"], ["build.plan", "Bounce planned again", median(plan), "ms"]
    ],
    checks: []
  };
}

async function slide() {
  const token = viewer(), { document } = token, { x, y } = document, g = canvas.grid.size;
  token.control({ releaseOthers: true });
  await waitFrames(30);
  const updates = watchCalls(token, "_onAnimationUpdate"), sights = watchCalls(token, "initializeVisionSource"), drawn = watchFrames();
  const start = performance.now();
  let seconds, off;
  try {
    await document.move([{ x: x + SLIDE_SQUARES * g, y }], { constrainOptions: { ignoreWalls: true } });
    await token.movementAnimationPromise;
    seconds = (performance.now() - start) / 1000;
    await waitFrames(3);
    const centre = document.getCenterPoint();
    off = Math.max(Math.abs(token.vision.x - centre.x), Math.abs(token.vision.y - centre.y), Math.abs(document.x - x - SLIDE_SQUARES * g));
  } finally {
    for (const watch of [updates, sights, drawn]) watch.stop();
    await document.move([{ x, y, action: "displace" }]);
  }
  const each = sights.calls.ms / sights.calls.count, skipped = Math.max(0, updates.calls.count - sights.calls.count);
  return {
    rows: [
      ["slide.fps", "Frames a second", 1000 / mean(drawn.gaps), ""], ["slide.worst", "Longest wait for a frame", Math.max(...drawn.gaps), "ms"],
      ["slide.sights", "Sight worked out, a second", sights.calls.count / seconds, ""], ["slide.sight", "Each time takes", each, "ms"],
      ["slide.saved", "Saved, a frame (estimate)", skipped * each / drawn.gaps.length, "ms"]
    ],
    checks: [["Sight ends where the token stopped", off < 1], ["Sight is worked out 35 times a second at most", sights.calls.count / seconds <= 35]]
  };
}

/** What Foundry does in the 40 frames after `change`. */
async function after(change) {
  const token = viewer(), lights = watchLights(), sights = watchCalls(token, "initializeVisionSource"), drawn = watchFrames();
  try { await change(token); await waitFrames(40); }
  finally { for (const watch of [lights, sights, drawn]) watch.stop(); }
  return { lights: lights.calls, sights: sights.calls, worst: Math.max(...drawn.gaps) };
}

async function select() {
  const token = viewer(), { elevation } = token.document;
  canvas.tokens.activate();
  canvas.tokens.releaseAll();
  await waitFrames(30);
  const picked = await after(() => token.control({ releaseOthers: true }));
  let raised;
  try { raised = await after(() => token.document.update({ elevation: elevation + 20 })); }
  finally { await token.document.update({ elevation }); }
  await waitFrames(30);
  const rows = (id, what, { lights, sights, worst }) => [
    [`${id}.lights`, `${what}, lights rebuilt`, lights.count, ""], [`${id}.ms`, "  time on lights", lights.ms, "ms"],
    [`${id}.sight`, "  time on its sight", sights.ms, "ms"], [`${id}.worst`, "  longest frame wait", worst, "ms"]
  ];
  // Wall Profile's rule: with Advanced Lighting on, no light's shape follows the height of the token you look through.
  const follow = game.modules.get("wall-profile")?.active && !game.settings.get("wall-profile", "advancedLighting") ? canvas.lighting.placeables.length : 0;
  return {
    rows: [...rows("select", "Selected", picked), ...rows("raise", "Raised", raised)],
    checks: [[`Selecting rebuilds ${follow} lights at most`, picked.lights.count <= follow], [`Raising rebuilds ${follow} lights at most`, raised.lights.count <= follow]]
  };
}

const TESTS = { frames, rebuilds, slide, select };

const figure = (value, unit) => (value === undefined ? "–" : `${Number(value.toFixed(1))}${unit && ` ${unit}`}`);

/** Results as the panel shows them: what passed and what failed, then each figure beside the last run's. */
export function resultText({ rows, checks }, before = {}) {
  const line = (label, now, last) => `${label.padEnd(28)}${now.padStart(9)}${last.padStart(9)}`;
  return [
    ...checks.map(([label, ok]) => `${ok ? "✓ Passed" : "✗ FAILED"}  ${label}`), "",
    line("", "Now", "Before"), ...rows.map(([id, label, value, unit]) => line(label, figure(value, unit), figure(before[id], unit)))
  ].join("\n");
}

/** Every test named, one after another, as one result. */
async function runAll(names) {
  const failures = () => api().status().failures.length, before = failures(), rows = [], checks = [];
  for (const name of names) {
    const result = await TESTS[name]();
    rows.push(...result.rows);
    checks.push(...result.checks);
  }
  return { rows, checks: [...checks, ["Penumbra reported no error", failures() === before]] };
}

/** Keeps these figures for the next run to show, and answers the ones kept before. */
function keepFigures(rows) {
  const before = JSON.parse(localStorage.getItem(KEPT)) ?? {};
  localStorage.setItem(KEPT, JSON.stringify({ ...before, ...Object.fromEntries(rows.map(([id, , value]) => [id, value])) }));
  return before;
}

const onStressScene = () => Boolean(canvas.scene && marked(canvas.scene.tokens, "viewer") && marked(canvas.scene.lights, "sun"));

let running = false;

/** Runs these tests in turn (all four when none is named) on the Stress scene and answers their results as text. */
export async function run(...names) {
  if (running) throw new Error("A stress test is already running. Wait for its results.");
  if (!onStressScene()) throw new Error("Open the Stress test's scene first.");
  running = true;
  try {
    const result = await runAll(names.length ? names : Object.keys(TESTS));
    return resultText(result, keepFigures(result.rows));
  } finally { running = false; }
}
