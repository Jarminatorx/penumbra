// The reach maps as shown. While walls move, a light's map glides from what's shown to its new one: swapped at once, it
// took the light out of a room whose door shuts before the lift could fade.

import { EASE_MS } from "./mesh.js";

const sameReach = (a, b) => { for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) return false; return true; };
const reachOf = data => { const out = new Uint8Array(data.length / 4); for (let i = 0; i < out.length; i++) out[i] = data[i * 4]; return out; };

function setReach(s) {
  for (let i = 0; i < s.from.length; i++) s.data[i * 4] = Math.round(s.from[i] + (s.to[i * 4] - s.from[i]) * s.t);
}

// Sends a light's shown map ({ data, to, from, t }, or undefined) to a new tile, gliding or at once; answers what to show.
// A glide under way goes on when the new tile reaches as far as its target.
export function aimReach(s, to, glide) {
  if (s?.to === to) return s;
  const gliding = !!s?.from && s.to.length === to.length;
  if (gliding && sameReach(s.to, to)) {
    const next = { ...s, to, data: to.slice() };
    setReach(next);
    return next;
  }
  if (!glide || !s || s.data.length !== to.length || sameReach(s.data, to)) return { data: to, to, from: null, t: 1 };
  const next = { data: to.slice(), to, from: reachOf(s.data), t: 0 };
  setReach(next);
  return next;
}

// Steps every gliding map; answers the keys of those that changed.
export function easeReach(shown, dt) {
  const moved = [];
  for (const [key, s] of shown) {
    if (!s.from) continue;
    s.t = Math.min(1, s.t + Math.max(0, dt) / EASE_MS);
    if (s.t < 1) setReach(s);
    else { s.data = s.to; s.from = null; }
    moved.push(key);
  }
  return moved;
}
