/**
 * The campus on the home page: a real Skyforge model drawn with plain WebGL.
 * It shows the four things the software does, each as a front moving outwards:
 * camera path, points, bare surface, photo texture.
 */
const MESH_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition; layout(location=1) in vec2 aUv;
uniform mat4 uView; uniform vec3 uMin, uRange; uniform vec2 uCentre; uniform float uRadius, uShift;
out vec3 vWorld; out vec2 vUv; out float vFar;
void main(){
  vWorld = aPosition*uRange+uMin; vUv = aUv;
  vFar = length(vWorld.xz-uCentre)/uRadius + 0.035*sin(vWorld.x*0.11)*cos(vWorld.z*0.13);
  gl_Position = uView*vec4(vWorld,1.0); gl_Position.xy += vec2(uShift,0.0)*gl_Position.w;
}`;
const MESH_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vWorld; in vec2 vUv; in float vFar;
uniform sampler2D uAtlas; uniform float uSurface, uTexture; uniform vec3 uAccent;
out vec4 colour;
void main(){
  if(vFar>uSurface) discard;
  vec3 n = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
  float light = 0.62+0.38*clamp(dot(n,normalize(vec3(0.35,0.8,0.45))),0.0,1.0);
  vec3 clay = vec3(0.86,0.875,0.89)*light*light*1.12;
  vec3 photo = texture(uAtlas,vUv).rgb;
  vec3 c = mix(clay,photo,smoothstep(uTexture,uTexture-0.05,vFar));
  float edge = max(smoothstep(uSurface-0.02,uSurface,vFar)*step(uSurface,1.35), smoothstep(uTexture-0.025,uTexture,vFar)*step(vFar,uTexture+0.004)*step(uTexture,1.35));
  colour = vec4(mix(c,uAccent,edge*0.9),1.0);
}`;
const POINT_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition; layout(location=1) in vec2 aUv;
uniform mat4 uView; uniform vec3 uMin, uRange, uAccent; uniform vec2 uCentre;
uniform float uRadius, uShift, uPoints, uSurface, uSize; uniform sampler2D uAtlas;
out vec3 vColour;
void main(){
  vec3 w = aPosition*uRange+uMin;
  float far = length(w.xz-uCentre)/uRadius + 0.035*sin(w.x*0.11)*cos(w.z*0.13);
  float age = clamp((uPoints-far)*5.0,0.0,1.0);
  w.y += (1.0-age)*(1.0-age)*46.0;
  gl_Position = uView*vec4(w,1.0); gl_Position.xy += vec2(uShift,0.0)*gl_Position.w;
  if(far>uPoints||far<uSurface-0.01) gl_Position = vec4(2.0,2.0,2.0,1.0);
  gl_PointSize = uSize*(1.0+1.4*(1.0-age));
  vColour = mix(uAccent,textureLod(uAtlas,aUv,1.0).rgb,age);
}`;
const FLAT_FRAGMENT = `#version 300 es
precision mediump float; in vec3 vColour; out vec4 colour; void main(){ colour=vec4(vColour,1.0); }`;
const LINE_VERTEX = `#version 300 es
precision highp float; layout(location=0) in vec4 aPoint; uniform mat4 uView; uniform float uShift, uPath, uFade; uniform vec3 uAccent;
out vec4 vLine; void main(){ gl_Position=uView*vec4(aPoint.xyz,1.0); gl_Position.xy+=vec2(uShift,0.0)*gl_Position.w; vLine=vec4(uAccent,step(aPoint.w,uPath)*uFade); }`;
const LINE_FRAGMENT = `#version 300 es
precision mediump float; in vec4 vLine; out vec4 colour; void main(){ if(vLine.a<0.01) discard; colour=vec4(vLine.rgb*vLine.a,vLine.a); }`;

/** The states the camera and the four fronts pass through as the page scrolls. */
export const STATES = [
  { yaw: 0.5, pitch: 0.42, distance: 560, lift: 62, shift: 0, path: 0, fade: 0, points: 1.6, surface: 1.6, texture: 1.6 },
  { yaw: 0.15, pitch: 0.5, distance: 760, lift: 20, shift: 0.26, path: 1, fade: 1, points: 0, surface: 0, texture: 0 },
  { yaw: 0.3, pitch: 0.62, distance: 660, lift: 0, shift: 0.26, path: 1, fade: 0.55, points: 1.6, surface: 0, texture: 0 },
  { yaw: 0.5, pitch: 0.52, distance: 560, lift: 0, shift: 0.26, path: 1, fade: 0, points: 1.6, surface: 1.6, texture: 0 },
  { yaw: 0.72, pitch: 0.46, distance: 500, lift: 10, shift: 0.2, path: 1, fade: 0, points: 1.6, surface: 1.6, texture: 1.6 },
];

const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]));
const multiply = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) for (let k = 0; k < 4; k += 1) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const minus = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function look(eye, target, fov, aspect) {
  const z = unit(minus(eye, target));
  const x = unit(cross([0, 1, 0], z));
  const y = cross(z, x);
  const f = 1 / Math.tan(fov / 2);
  const near = 4;
  const far = 4000;
  return multiply(
    new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]),
    new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]),
  );
}

async function loadModel(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`model ${response.status}`);
  const raw = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const metaLength = new DataView(raw.buffer).getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + metaLength)));
  let at = 4 + metaLength;
  const read = (length, bytes, target, stride = 1, offset = 0) => {
    let value = 0;
    for (let i = 0; i < length; i += 1) {
      let d = raw[at + i] | (raw[at + length + i] << 8);
      if (bytes === 3) d |= raw[at + 2 * length + i] << 16;
      value += (d >>> 1) ^ -(d & 1);
      target[i * stride + offset] = value;
    }
    at += length * bytes;
  };
  const positions = new Int16Array(meta.count * 4);
  const uvs = new Int16Array(meta.count * 2);
  for (let k = 0; k < 3; k += 1) read(meta.count, 2, positions, 4, k);
  for (let k = 0; k < 2; k += 1) read(meta.count, 2, uvs, 2, k);
  const indices = new Uint32Array(meta.indices);
  read(meta.indices, 3, indices);
  return { meta, positions, uvs, indices };
}

/** Flight path and camera outlines as line segments; w is the order they appear in. */
function cameraLines(cameras) {
  const out = [];
  cameras.forEach((camera, i) => {
    const order = i / cameras.length;
    const next = cameras[i + 1];
    if (next && next.video === camera.video) out.push(...camera.position, order, ...next.position, order);
    if (i % 3) return;
    const forward = unit(minus(camera.target, camera.position));
    const right = unit(cross(forward, [0, 1, 0]));
    const up = cross(right, forward);
    const corner = (a, b) => camera.position.map((v, k) => v + forward[k] * 17 + right[k] * a * 10.5 + up[k] * b * 6);
    const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    corners.forEach((c, k) => out.push(...camera.position, order, ...c, order, ...c, order, ...corners[(k + 1) % 4], order));
  });
  return new Float32Array(out);
}

/**
 * Starts the scene. `progress()` returns the scroll position in states, for
 * example 1.5 for halfway between the second and third.
 */
export async function startScene(canvas, { model, atlas, progress, still = false, onReady }) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('no WebGL 2');
  const [{ meta, positions, uvs, indices }, picture] = await Promise.all([
    loadModel(model),
    fetch(atlas).then((r) => r.blob()).then((b) => createImageBitmap(b, { colorSpaceConversion: 'none' })),
  ]);

  const program = (vertex, fragment) => {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(p, shader);
    }
    gl.linkProgram(p);
    const places = {};
    return { use: () => gl.useProgram(p), at: (name) => (places[name] ??= gl.getUniformLocation(p, name)) };
  };
  const mesh = program(MESH_VERTEX, MESH_FRAGMENT);
  const cloud = program(POINT_VERTEX, FLAT_FRAGMENT);
  const lines = program(LINE_VERTEX, LINE_FRAGMENT);

  const buffer = (target, data) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
  const shape = gl.createVertexArray();
  gl.bindVertexArray(shape);
  buffer(gl.ARRAY_BUFFER, positions);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.SHORT, true, 8, 0);
  buffer(gl.ARRAY_BUFFER, uvs);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.SHORT, true, 4, 0);
  buffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  const path = gl.createVertexArray();
  gl.bindVertexArray(path);
  const segments = cameraLines(meta.cameras);
  buffer(gl.ARRAY_BUFFER, segments);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  const sharper = gl.getExtension('EXT_texture_filter_anisotropic');
  if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);

  const range = meta.max.map((v, k) => v - meta.min[k]);
  const [cx, cy, cz] = meta.focus.center;
  const accent = [0.91, 0.31, 0.06];
  let turn = 0;
  let nudge = 0;
  let held = null;
  let shown = null;
  let visible = true;
  let began = 0;
  let last = 0;

  canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') { held = e.clientX; canvas.setPointerCapture(e.pointerId); } });
  canvas.addEventListener('pointermove', (e) => { if (held != null) { nudge += (e.clientX - held) * 0.005; held = e.clientX; } });
  for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { held = null; });

  const draw = (now) => {
    const step = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!visible && shown) { requestAnimationFrame(draw); return; }
    const ratio = Math.min(window.devicePixelRatio || 1, 1.75);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const p = Math.max(0, Math.min(STATES.length - 1, progress()));
    const from = Math.min(STATES.length - 2, Math.floor(p));
    // Each state holds for a while so its words can be read before the next.
    const t = Math.max(0, Math.min(1, (p - from - 0.12) / 0.76));
    const want = blend(STATES[from], STATES[from + 1], t * t * (3 - 2 * t));
    if (from === 0) {
      // The finished model has to leave before the camera path arrives.
      want.texture = mix(1.6, 0, Math.min(1, t * 1.7));
      want.surface = want.texture;
      want.points = want.texture;
    }
    shown = shown ? blend(shown, want, 1 - Math.exp(-step * 7)) : want;
    if (!began) began = now;
    const age = still ? 9 : (now - began) / 1000;
    // A slow sway keeps the camera on the side the drone filmed.
    if (!still && held == null) turn = 0.16 * Math.sin(age * 0.18);

    const narrow = canvas.clientWidth < 820;
    const away = shown.distance * (narrow ? 1.35 : Math.max(1, 1.5 / (width / height)));
    const yaw = shown.yaw + turn + nudge;
    const eye = [cx + Math.sin(yaw) * Math.cos(shown.pitch) * away, cy + Math.sin(shown.pitch) * away, cz + Math.cos(yaw) * Math.cos(shown.pitch) * away];
    const view = look(eye, [cx, cy + shown.lift, cz], 0.72, width / height);
    const shift = narrow ? 0 : shown.shift;
    // The opening: points, surface and texture arrive one after the other.
    const open = (delay) => Math.max(0, (age - delay) * 0.85);
    const values = { points: Math.min(shown.points, open(0.1)), surface: Math.min(shown.surface, open(0.8)), texture: Math.min(shown.texture, open(1.5)) };

    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    const common = (s) => {
      s.use();
      gl.uniformMatrix4fv(s.at('uView'), false, view);
      gl.uniform3fv(s.at('uMin'), meta.min);
      gl.uniform3fv(s.at('uRange'), range);
      gl.uniform2f(s.at('uCentre'), cx, cz);
      gl.uniform1f(s.at('uRadius'), meta.focus.radius * 1.12);
      gl.uniform1f(s.at('uShift'), shift);
      gl.uniform3fv(s.at('uAccent'), accent);
      gl.uniform1f(s.at('uSurface'), values.surface);
    };
    gl.bindVertexArray(shape);
    if (values.surface > 0.01) {
      common(mesh);
      gl.uniform1f(mesh.at('uTexture'), values.texture);
      gl.drawElements(gl.TRIANGLES, meta.indices, gl.UNSIGNED_INT, 0);
    }
    if (values.points > 0.01 && values.surface < 1.4) {
      common(cloud);
      gl.uniform1f(cloud.at('uPoints'), values.points);
      gl.uniform1f(cloud.at('uSize'), 1.7 * ratio);
      gl.drawArrays(gl.POINTS, 0, meta.count);
    }
    if (shown.fade > 0.02) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(path);
      lines.use();
      gl.uniformMatrix4fv(lines.at('uView'), false, view);
      gl.uniform1f(lines.at('uShift'), shift);
      gl.uniform1f(lines.at('uPath'), shown.path);
      gl.uniform1f(lines.at('uFade'), shown.fade);
      gl.uniform3fv(lines.at('uAccent'), accent);
      gl.drawArrays(gl.LINES, 0, segments.length / 4);
    }
    if (onReady) { onReady(); onReady = null; }
    requestAnimationFrame(draw);
  };
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe(canvas);
  requestAnimationFrame(draw);
}
