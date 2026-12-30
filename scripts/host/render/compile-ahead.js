import { errorOnce } from "../../core/report.js";

const started = new WeakSet();

function failed(err) {
  errorOnce("compileAhead", "a shader couldn't be compiled ahead; its first draw may freeze the page for a moment", err);
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return shader;
}

function link(gl, shaders, attributes = []) {
  const program = gl.createProgram();
  for (const shader of shaders) gl.attachShader(program, shader);
  attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
  gl.linkProgram(program);
  return program;
}

function attributesOf(gl, program) {
  const count = gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES);
  return Array.from({ length: count }, (_, i) => gl.getActiveAttrib(program, i).name).sort((a, b) => (a > b ? 1 : -1));
}

// Resolves once the browser has linked the program in the background; false when the graphics context is lost.
function linked(gl, { COMPLETION_STATUS_KHR }, program) {
  return new Promise((resolve, reject) => {
    const poll = () => {
      try {
        if (gl.isContextLost()) resolve(false);
        else if (gl.getProgramParameter(program, COMPLETION_STATUS_KHR)) resolve(true);
        else requestAnimationFrame(poll);
      } catch (err) { reject(err); }
    };
    poll();
  });
}

// PIXI links a program, then links it again with its attributes in order, so both links are done here.
async function compileOne(gl, parallel, { vertexSrc, fragmentSrc }) {
  const shaders = [compile(gl, gl.VERTEX_SHADER, vertexSrc), compile(gl, gl.FRAGMENT_SHADER, fragmentSrc)];
  const first = link(gl, shaders);
  if (!await linked(gl, parallel, first)) return;
  // A source that doesn't compile is PIXI's to report, when it draws.
  const second = gl.getProgramParameter(first, gl.LINK_STATUS) ? link(gl, shaders, attributesOf(gl, first)) : null;
  if (second && !await linked(gl, parallel, second)) return;
  for (const program of [first, second]) if (program) gl.deleteProgram(program);
  for (const shader of shaders) gl.deleteShader(shader);
}

// Compiles PIXI programs in the background. The browser keeps programs by source, so PIXI's own compile then finds them done.
// Without the parallel extension a compile here would freeze the page too, so nothing is done.
export function compileAhead(programs) {
  const gl = canvas?.app?.renderer?.gl;
  if (!gl) return;
  try {
    const parallel = gl.getExtension("KHR_parallel_shader_compile");
    if (!parallel) return;
    for (const program of programs) {
      if (!program || started.has(program)) continue;
      started.add(program);
      compileOne(gl, parallel, program).catch(failed);
    }
  } catch (err) { failed(err); }
}
