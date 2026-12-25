/**
 * Satellite imagery compared with the reconstruction, in the shared viewer.
 *
 * The satellite pass projects the picture straight down onto the scene: onto a
 * ground plane that carries on past the model, and optionally onto the model
 * itself, where walls are left grey because a satellite never photographed them.
 */

import * as THREE from 'three';
import { textureMatrix } from '../../lib/satellite.mjs';

const vertexShader = /* glsl */`
  #include <clipping_planes_pars_vertex>
  varying vec3 vWorld;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }`;

const fragmentShader = /* glsl */`
  #include <clipping_planes_pars_fragment>
  uniform sampler2D map;
  uniform mat3 toUv;
  uniform float drape;
  uniform float dim;
  varying vec3 vWorld;
  void main() {
    #include <clipping_planes_fragment>
    vec2 uv = (toUv * vec3(vWorld.x, vWorld.z, 1.0)).xy;
    bool outside = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0;
    if (outside && drape < 0.5) discard;
    vec3 colour = outside ? vec3(0.16) : texture2D(map, uv).rgb;
    if (drape > 0.5) {
      vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
      // Relief shading, or a draped model reads as a flat picture.
      float light = 0.72 + 0.28 * abs(dot(n, normalize(vec3(0.45, 0.8, 0.4))));
      float wall = 1.0 - smoothstep(0.25, 0.5, abs(n.y));
      colour = mix(colour, vec3(0.30, 0.31, 0.32), wall) * light;
    }
    float grey = dot(colour, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor = vec4(mix(colour, vec3(grey) * 0.55, dim), 1.0);
    #include <colorspace_fragment>
  }`;

const material = (clipping) => new THREE.ShaderMaterial({
  vertexShader, fragmentShader, clipping, side: THREE.DoubleSide,
  uniforms: { map: { value: null }, toUv: { value: new THREE.Matrix3() }, drape: { value: clipping ? 1 : 0 }, dim: { value: 0 } },
});

export class SatelliteController {
  constructor(viewer) {
    this.viewer = viewer;
    this.active = false;
    this.settings = { mode: 'slider', split: 0.5, drape: false, surroundings: true, height: 0 };
    this.before = null;
    this.after = null;
    this.drapeMaterial = material(true);
    this.groundMaterial = material(false);
    this.groundMaterial.polygonOffset = true;
    this.groundMaterial.polygonOffsetFactor = 2;
    this.groundMaterial.polygonOffsetUnits = 8;
    this.map = new THREE.Scene();
    this.plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.groundMaterial);
    this.plane.frustumCulled = false;
    this.map.add(this.plane);
    this.buildDivider();
  }

  /** Centre of the filmed area, which the alignment turns around. */
  centre() {
    const focus = this.viewer.views?.focus;
    if (focus) return [focus.center[0], focus.center[2]];
    const box = this.viewer.objects.mesh ? new THREE.Box3().setFromObject(this.viewer.objects.mesh) : null;
    if (!box || box.isEmpty()) return [0, 0];
    const c = box.getCenter(new THREE.Vector3());
    return [c.x, c.z];
  }

  bounds() {
    const focus = this.viewer.views?.focus;
    if (focus) return { min: focus.min, max: focus.max };
    const box = new THREE.Box3().setFromObject(this.viewer.objects.mesh);
    return { min: [box.min.x, box.min.z], max: [box.max.x, box.max.z] };
  }

  /** Low ground inside the filmed area, so the map sits under the model. */
  groundLevel() {
    const { min, max } = this.bounds();
    const heights = [];
    const p = new THREE.Vector3();
    this.viewer.objects.mesh?.traverse((node) => {
      const position = node.isMesh && !node.userData.isOverlay && node.geometry.attributes.position;
      if (!position) return;
      const step = Math.max(1, Math.floor(position.count / 40000));
      for (let i = 0; i < position.count; i += step) {
        p.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
        if (p.x >= min[0] && p.x <= max[0] && p.z >= min[1] && p.z <= max[1]) heights.push(p.y);
      }
    });
    heights.sort((a, b) => a - b);
    return heights.length ? heights[Math.floor(heights.length * 0.06)] : 0;
  }

  layer(mosaic) {
    if (!mosaic) return null;
    const texture = new THREE.CanvasTexture(mosaic.canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = this.viewer.renderer.capabilities.getMaxAnisotropy();
    return { texture, plan: mosaic.plan, label: mosaic.source.label, attribution: mosaic.source.attribution, matrix: new THREE.Matrix3() };
  }

  /** `after` null compares with the reconstruction instead of a second date. */
  show({ before, after = null, align }) {
    this.release();
    this.before = this.layer(before);
    this.after = this.layer(after);
    this.level = this.groundLevel();
    this.active = true;
    this.setAlign(align);
    this.viewer.applyLayers();
    this.updateDivider();
  }

  setAlign(align) {
    this.align = align;
    const centre = this.centre();
    for (const layer of [this.before, this.after]) if (layer) layer.matrix.set(...textureMatrix(align, centre, layer.plan));
    const plan = this.before?.plan;
    if (plan) {
      const size = (Math.max(plan.columns, plan.rows) * 256 * plan.resolution * 3) / align.scale;
      this.plane.scale.set(size, 1, size);
      this.plane.position.set(centre[0], this.level + this.settings.height, centre[1]);
      this.plane.updateMatrixWorld(true);
    }
    this.viewer.invalidate();
  }

  set(changes) {
    Object.assign(this.settings, changes);
    this.settings.split = Math.min(0.98, Math.max(0.02, this.settings.split));
    if (this.active) this.setAlign(this.align);
    this.updateDivider();
  }

  pass(layer, camera) {
    const { renderer, scene, objects, grid, measureGroup } = this.viewer;
    const { drape, surroundings } = this.settings;
    const hidden = [];
    const hide = (object) => { if (object?.visible) { object.visible = false; hidden.push(object); } };
    hide(grid);
    if (layer) {
      hide(measureGroup);
      hide(objects.cloud);
      if (!drape) hide(objects.mesh);
      this.use(this.drapeMaterial, layer);
      scene.overrideMaterial = this.drapeMaterial;
    }
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    for (const object of hidden) object.visible = true;
    if (!layer && !surroundings) return;
    // Beside the drone model the map is only context, so it is dimmed to keep
    // what was measured distinct from what was not.
    this.use(this.groundMaterial, layer || this.before, layer ? 0 : 0.6);
    renderer.autoClear = false;
    renderer.render(this.map, camera);
    renderer.autoClear = true;
  }

  use(target, layer, dim = 0) {
    target.uniforms.map.value = layer.texture;
    target.uniforms.toUv.value.copy(layer.matrix);
    target.uniforms.dim.value = dim;
  }

  render(renderer, scene, camera) {
    const { mode, split } = this.settings;
    if (mode === 'before' || mode === 'after') {
      this.pass(mode === 'before' ? this.before : this.after, camera);
      return;
    }
    const width = renderer.domElement.clientWidth;
    const height = renderer.domElement.clientHeight;
    const side = mode === 'side';
    const cut = Math.round(width * (side ? 0.5 : split));
    const aspect = camera.aspect;
    renderer.setScissorTest(true);
    for (const [layer, x, w] of [[this.before, 0, cut], [this.after, cut, width - cut]]) {
      if (side) {
        renderer.setViewport(x, 0, w, height);
        camera.aspect = w / height;
        camera.updateProjectionMatrix();
      }
      renderer.setScissor(x, 0, w, height);
      this.pass(layer, camera);
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  /**
   * The reconstruction seen from straight above, for picking landmarks.
   * Returns a canvas and the ground position of its pixels.
   */
  snapshot(pixels = 1600) {
    const { renderer, scene, grid, measureGroup } = this.viewer;
    const { min, max } = this.bounds();
    const span = Math.max(max[0] - min[0], max[1] - min[1]);
    const c = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2];
    const camera = new THREE.OrthographicCamera(-span / 2, span / 2, span / 2, -span / 2, 0.1, 20000);
    camera.position.set(c[0], 10000, c[1]);
    camera.up.set(0, 0, -1);
    camera.lookAt(c[0], 0, c[1]);
    camera.updateMatrixWorld(true);
    const visible = [grid.visible, measureGroup.visible];
    grid.visible = false;
    measureGroup.visible = false;
    const ratio = renderer.getPixelRatio();
    const canvas = document.createElement('canvas');
    canvas.width = pixels;
    canvas.height = pixels;
    renderer.setPixelRatio(1);
    renderer.setSize(pixels, pixels, false);
    renderer.render(scene, camera);
    // Read in the same task: the drawing buffer is not preserved after it.
    canvas.getContext('2d').drawImage(renderer.domElement, 0, 0);
    [grid.visible, measureGroup.visible] = visible;
    renderer.setPixelRatio(ratio);
    this.viewer.resize();
    const step = span / pixels;
    return { canvas, toModel: ([px, py]) => [c[0] - span / 2 + px * step, c[1] - span / 2 + py * step] };
  }

  // --- The draggable divider and the captions over the canvas --------------

  buildDivider() {
    const make = (css, parent) => {
      const node = document.createElement('div');
      node.style.cssText = css;
      parent.append(node);
      return node;
    };
    const chip = 'position:absolute;padding:4px 10px;border-radius:6px;background:rgba(10,16,22,.82);color:#e6edf3;font-size:12px;white-space:nowrap;';
    this.overlay = document.createElement('div');
    this.overlay.style.cssText = 'position:absolute;inset:0;pointer-events:none;display:none;z-index:4;overflow:hidden';
    this.viewer.canvas.parentElement?.append(this.overlay);
    this.leftChip = make(`${chip}bottom:150px;`, this.overlay);
    this.rightChip = make(`${chip}bottom:150px;`, this.overlay);
    this.credit = make('position:absolute;right:0;bottom:0;padding:1px 6px;background:rgba(10,16,22,.75);color:#a9b6c2;font-size:10px;max-width:70%', this.overlay);
    this.divider = make('position:absolute;top:0;bottom:0;width:28px;margin-left:-14px;pointer-events:auto;cursor:ew-resize;touch-action:none', this.overlay);
    this.divider.setAttribute('role', 'separator');
    this.divider.setAttribute('aria-label', 'Drag to compare before and after');
    make('position:absolute;left:13px;top:0;bottom:0;width:2px;background:#fff;opacity:.9', this.divider);
    make('position:absolute;left:-2px;top:50%;width:32px;height:32px;margin-top:-16px;border-radius:50%;background:#fff;color:#0f1821;display:grid;place-items:center;font-size:14px', this.divider).textContent = '⇆';
    this.divider.addEventListener('pointerdown', (event) => { this.divider.setPointerCapture(event.pointerId); event.preventDefault(); });
    this.divider.addEventListener('pointermove', (event) => {
      if (!this.divider.hasPointerCapture(event.pointerId)) return;
      const rect = this.viewer.canvas.getBoundingClientRect();
      this.set({ split: (event.clientX - rect.left) / rect.width });
    });
  }

  updateDivider() {
    this.overlay.style.display = this.active ? 'block' : 'none';
    if (!this.active) return;
    const { mode, split } = this.settings;
    const cut = `${(mode === 'side' ? 0.5 : split) * 100}%`;
    this.divider.style.display = mode === 'slider' ? 'block' : 'none';
    this.divider.style.left = cut;
    this.leftChip.textContent = `Satellite · ${this.before.label}`;
    this.rightChip.textContent = this.after ? `Satellite · ${this.after.label}` : 'Your 3D model';
    const single = mode === 'before' || mode === 'after';
    this.leftChip.style.display = mode === 'after' ? 'none' : 'block';
    this.rightChip.style.display = mode === 'before' ? 'none' : 'block';
    this.leftChip.style.right = single ? 'auto' : `calc(100% - ${cut} + 20px)`;
    this.leftChip.style.left = single ? '50%' : 'auto';
    this.rightChip.style.left = single ? '50%' : `calc(${cut} + 20px)`;
    this.credit.textContent = [...new Set([this.before.attribution, this.after?.attribution].filter(Boolean))].join(' · ');
  }

  release() {
    this.before?.texture.dispose();
    this.after?.texture.dispose();
    this.before = null;
    this.after = null;
  }

  disable() {
    if (!this.active) return;
    this.release();
    this.active = false;
    this.updateDivider();
    this.viewer.applyLayers();
    this.onClosed?.();
  }
}
