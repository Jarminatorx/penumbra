import { later } from "../../host/frame/schedule.js";
import { dropTarget, restoreTargetAfter, sizedTarget } from "../../host/render/gpu.js";
import { lightSources } from "../../host/scene/lights.js";
import { keepId, paintShade, shadeOn } from "./terrain.js";

// How much of a light hills and cliffs keep from each cell of a grid: read back from the shade its mask draws, so that what
// is worked out from it agrees with the picture.

// Light → { key, cells, pending }: the last shade read, and the read under way.
const reads = new Map();

// The shade over the grid, drawn small.
function draw(renderer, on, { rect, cell, w, h }) {
  const target = sizedTarget(null, w, h, { scaleMode: PIXI.SCALE_MODES.NEAREST });
  target.baseTexture.clearColor = [0, 0, 0, 0];
  paintShade(renderer, target, on, new Float32Array([rect.x, rect.y, w * cell, h * cell]), true);
  return target;
}

const sharesOf = bytes => Float32Array.from({ length: bytes.length / 4 }, (_, i) => bytes[4 * i] / 255);

// Waits for the card, which may have a frame's work to finish first.
function readNow(renderer, on, grid) {
  const { gl } = renderer, bytes = new Uint8Array(grid.w * grid.h * 4);
  restoreTargetAfter(renderer, () => {
    const target = draw(renderer, on, grid);
    renderer.renderTexture.bind(target);
    gl.readPixels(0, 0, grid.w, grid.h, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    dropTarget(target);
  });
  return sharesOf(bytes);
}

// Asks the card for it and collects it in a later frame. Returns what gives the read up.
function readLater(renderer, on, grid, done) {
  const { gl } = renderer, size = grid.w * grid.h * 4, buffer = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  try {
    gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ);
    restoreTargetAfter(renderer, () => {
      const target = draw(renderer, on, grid);
      renderer.renderTexture.bind(target);
      gl.readPixels(0, 0, grid.w, grid.h, gl.RGBA, gl.UNSIGNED_BYTE, 0);
      dropTarget(target);
    });
  } finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  let waiting = null;
  const end = () => { waiting?.cancel(); gl.deleteSync(fence); gl.deleteBuffer(buffer); };
  const look = () => {
    if (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) { waiting = later("softShadows.groundShade", 0, look); return; }
    const bytes = new Uint8Array(size);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    end();
    done(sharesOf(bytes));
  };
  waiting = later("softShadows.groundShade", 0, look);
  return end;
}

function forgetGone() {
  const here = new Set([...lightSources()].map(keepId));
  for (const [id, { pending }] of reads) if (!here.has(id)) { pending?.(); reads.delete(id); }
}

export function dropGroundShades() {
  for (const { pending } of reads.values()) pending?.();
  reads.clear();
}

// Null for a light no ground shades. `key` names the shade; `cells(grid, onLate)` gives the share kept from each cell, 0 to 1.
// While a light moves it gives the last shade read, and calls onLate once the newer one is here.
export function groundShade(source) {
  const on = shadeOn(source);
  if (!on) return null;
  return {
    key: on.key,
    cells(grid, onLate) {
      const { renderer } = canvas.app, { rect, w, h } = grid, id = keepId(source), key = [on.key, rect.x, rect.y, w, h].join("|");
      const was = reads.get(id);
      if (was?.key === key) return was.cells;
      if (was?.cells.length === w * h) {
        was.pending ??= readLater(renderer, on, grid, cells => { Object.assign(was, { key, cells, pending: null }); onLate?.(); });
        return was.cells;
      }
      was?.pending?.();
      forgetGone();
      const cells = readNow(renderer, on, grid);
      reads.set(id, { key, cells, pending: null });
      return cells;
    }
  };
}
