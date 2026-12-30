// In the page: the shade of the ground as effects/soft-shadows/terrain.js draws it into a mask, read back.
// field: what Heightmaps' api.ground gives; scene: [x, y, w, h] in px; level: Penumbra's Quality.
export async function setUp(field, { level = 5, scene }) {
  const settings = { performanceMode: 1, "general.quality": level };
  window.Hooks = { on() {}, once() {}, callAll() {} };
  window.game = { settings: { get: (m, k) => settings[k] }, modules: { get: id => (id === "heightmaps" ? { active: true, api: { ground: () => field } } : undefined) } };
  const app = new PIXI.Application({ width: 16, height: 16 }), gl = app.renderer.gl;
  window.canvas = { app, ready: true, level: null, dimensions: { size: 100, distance: 5, distancePixels: 20 }, effects: { lightSources: new Map() }, scene: { grid: { distance: 5, size: 100 } } };
  const terrain = await pageImport("http://t/scripts/effects/soft-shadows/terrain.js");
  const { pxPerUnit } = await pageImport("http://t/scripts/host/scene/canvas.js");
  const { sizedTarget } = await pageImport("http://t/scripts/host/render/gpu.js");
  const FAR = 1e5, tan = deg => Math.tan(deg * Math.PI / 180), k = pxPerUnit();

  // toLight: degrees, 0 east and 90 south; size: the disc's radius in degrees; rect: the part of the scene, drawn w × h
  // texels; mask: what the walls left in it, [red, green, blue].
  const draw = ({ toLight, altitude, size, rect, w, h, mask = [0, 0, 0] }) => {
    const a = toLight * Math.PI / 180, floor = field.floor * k, source = { sourceId: "light", level: null };
    const bulb = { dir: [Math.cos(a), Math.sin(a), FAR], r: FAR * tan(size), floor, z: floor + FAR * tan(altitude) };
    const job = { terrain: terrain.terrainFor(source, { rect: scene }, bulb), rect: new Float32Array(rect) };
    const rt = sizedTarget(null, w, h);
    rt.baseTexture.clearColor = [...mask, 1];
    app.renderer.render(new PIXI.Container(), { renderTexture: rt, clear: true });
    const start = performance.now();
    terrain.drawTerrain(app.renderer, rt, job, source);
    const px = new Uint8Array(w * h * 4);
    app.renderer.renderTexture.bind(rt);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const ms = performance.now() - start, error = gl.getError();
    rt.destroy(true);
    const channel = c => Array.from({ length: w * h }, (_, i) => px[i * 4 + c] / 255);
    return { dark: channel(0), green: channel(1), blue: channel(2), ms, error, key: job.terrain.key };
  };
  return { draw, k };
}
