// A stand-in for scripts/host/index.js: it records what a part installs, and a test runs those pieces by hand.
export function fakeHost({ settings = {}, debug = false } = {}) {
  const installed = { wraps: {}, hooks: {}, lightEvents: {}, tearDowns: {}, frames: {}, once: {}, wallListeners: [], heightListeners: [], edgeListeners: [], liveSwitches: {} };
  const add = (map, key, value) => { (map[key] ??= []).push(value); };
  const host = {
    installed,
    wrap(path, fn, consequence) {
      if (typeof consequence !== "string" || !consequence) throw new Error(`a wrap of ${path} says nothing of what happens without it`);
      add(installed.wraps, path, fn);
      return true;
    },
    on(hook, fn) { add(installed.hooks, hook, fn); },
    once(hook, fn) { add(installed.hooks, hook, fn); },
    onLightEvent(hook, id, fn, options = {}) { add(installed.lightEvents, hook, { id, fn, ...options }); },
    onTearDown(id, dispose) { installed.tearDowns[id] = dispose; },
    everyFrame(slot, id, fn) {
      const task = installed.frames[id] = { slot, fn, running: false };
      return { start() { task.running = true; }, stop() { task.running = false; }, get running() { return task.running; } };
    },
    nextFrame(id, fn) { installed.once[id] = fn; },
    onWallsChanged(listener) { installed.wallListeners.push(listener); },
    onDefaultWallHeightChanged(listener) { installed.heightListeners.push(listener); },
    onEdgesChanged(listener) { installed.edgeListeners.push(listener); },
    setting: key => settings[key],
    debugOn: () => debug,
    liveSwitch(feature, onChange) { installed.liveSwitches[feature] = onChange; },
    diagnose: () => null,
    /** Calls a wrapped method as Foundry would: each handler in turn, outermost first, then `original`. */
    callWrapped(path, self, original, ...args) {
      const chain = installed.wraps[path];
      const step = (i, ...a) => (i < chain.length ? chain[i].call(self, (...b) => step(i + 1, ...b), ...a) : original.apply(self, a));
      return step(0, ...args);
    },
    fire(hook, ...args) { for (const fn of installed.hooks[hook] ?? []) fn(...args); },
    fireLightEvent(hook, ...args) { for (const { fn } of installed.lightEvents[hook] ?? []) fn(...args); }
  };
  return host;
}
