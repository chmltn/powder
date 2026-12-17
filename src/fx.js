// fx.js: powder snow. SnowFx = pooled spray/sparkle particles (one Points, ring buffer,
// soft round sprites with per-particle size + fade). AmbientSnow = light falling flakes
// around the camera, animated and wrapped entirely in the vertex shader (no CPU cost).
import { view } from './view.js';
import * as THREE from 'three';

const FLAKE_MULT = 2.2;          // flakes spawned per requested particle
const PUFF_RATIO = 0.22;         // soft powder-cloud puffs per requested particle (white spray only)
const FLAKE_SIZE = [0.07, 0.22];
const PUFF_SIZE = [0.6, 2.2];    // grows from start to end of life
const SNOW_TINT = new THREE.Color(0xd6e6ff);
const AMBIENT_COUNT = 4500;   // steady light snowfall
const AMBIENT_BOX = new THREE.Vector3(70, 34, 70);
const WIND = [1.1, 0.4];       // m/s drift (x, z)

const pixelScale = () => view.h * view.ratio * 0.5;
const PUFF_MAX = 110;            // puffs live in their own ring: caps big transparent overdraw
const MAX_POINT_PX = 170.0;

const SPRAY_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uScale;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(aSize * uScale * projectionMatrix[1][1] / max(0.1, -mv.z), 1.0, ${MAX_POINT_PX.toFixed(1)});
    vAlpha = aAlpha;
    vColor = aColor;
  }`;

const SOFT_FRAG = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    float a = 1.0 - smoothstep(0.0, 0.5, d);
    vec3 c = vColor * mix(vec3(1.0), vec3(0.74, 0.82, 0.96), smoothstep(0.25, 0.95, gl_PointCoord.y));
    gl_FragColor = vec4(c, a * a * vAlpha);
    #include <colorspace_fragment>
  }`;

export class SnowFx {
  constructor(scene, max = 2800) {
    this.max = max;
    this.next = PUFF_MAX; // flakes ring: [PUFF_MAX, max)
    this.nextPuff = 0;     // puffs ring:  [0, PUFF_MAX)
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.grav = new Float32Array(max);
    for (let i = 0; i < max; i++) this.pos[i * 3 + 1] = -1e5;

    const geo = new THREE.BufferGeometry();
    const dyn = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    this.posAttr = dyn(this.pos, 3);
    this.sizeAttr = dyn(this.size, 1);
    this.alphaAttr = dyn(this.alpha, 1);
    this.colAttr = dyn(this.col, 3);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aColor', this.colAttr);
    this.uniforms = { uScale: { value: pixelScale() } };
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: SPRAY_VERT, fragmentShader: SOFT_FRAG,
      transparent: true, depthWrite: false,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    scene.add(this.points);
    this.tmp = new THREE.Color();
    this.tmp2 = new THREE.Color();
    this.colorDirty = false;
    this.ambient = new AmbientSnow(scene);
  }

  spawn(x, y, z, o, puff) {
    const i = puff ? this.takePuff() : this.takeFlake(), j = i * 3, s = o.spread ?? 1;
    const jitter = puff ? 0.35 : 0.5;
    this.pos[j] = x + (Math.random() - 0.5) * jitter;
    this.pos[j + 1] = y + Math.random() * 0.15;
    this.pos[j + 2] = z + (Math.random() - 0.5) * jitter;
    const vs = puff ? 0.45 : 1;
    this.vel[j] = ((o.vx || 0) + (Math.random() * 2 - 1) * s) * vs;
    this.vel[j + 1] = ((o.vy || 0) + Math.random() * s) * (puff ? 0.35 : 1);
    this.vel[j + 2] = ((o.vz || 0) + (Math.random() * 2 - 1) * s) * vs;
    const life = (o.life ?? 0.8) * (0.6 + Math.random() * 0.7) * (puff ? 1.6 : 1);
    this.life[i] = this.maxLife[i] = life;
    if (puff) {
      this.s0[i] = PUFF_SIZE[0] * (0.7 + Math.random() * 0.6);
      this.s1[i] = PUFF_SIZE[1] * (0.7 + Math.random() * 0.6);
      this.a0[i] = 0.22 + Math.random() * 0.14;
      this.grav[i] = 0.4;
    } else {
      const sz = FLAKE_SIZE[0] + Math.pow(Math.random(), 2) * (FLAKE_SIZE[1] - FLAKE_SIZE[0]);
      this.s0[i] = this.s1[i] = sz * (o.sizeMul ?? 1);
      this.a0[i] = 0.75 + Math.random() * 0.25;
      this.grav[i] = 3.2 + Math.random() * 2.5;
    }
    // slight per-particle variation between the base colour and a cool blue-white
    const c = this.tmp2.copy(this.tmp).lerp(SNOW_TINT, Math.random() * (o.tint ?? 0.5));
    const b = 0.92 + Math.random() * 0.08;
    this.col[j] = c.r * b; this.col[j + 1] = c.g * b; this.col[j + 2] = c.b * b;
    this.colorDirty = true;
  }

  // o: { color, vx, vy, vz, spread, life, puff (ratio), sizeMul, tint }
  emit(x, y, z, n, o = {}) {
    this.tmp.set(o.color ?? 0xffffff);
    const flakes = Math.round(n * FLAKE_MULT);
    const puffs = Math.round(n * (o.puff ?? PUFF_RATIO) + Math.random() * 0.5);
    for (let k = 0; k < flakes; k++) this.spawn(x, y, z, o, false);
    for (let k = 0; k < puffs; k++) this.spawn(x, y, z, o, true);
  }

  takePuff() { const i = this.nextPuff; this.nextPuff = (i + 1) % PUFF_MAX; return i; }
  takeFlake() { const i = this.next; this.next = i + 1 >= this.max ? PUFF_MAX : i + 1; return i; }

  // o: { color, vx, vz (inherited), size: [start, end], alpha, life }
  cloud(x, y, z, n, o = {}) {
    this.tmp.set(o.color ?? 0xffffff);
    const [sa, sb] = o.size ?? [1.0, 3.6];
    for (let k = 0; k < n; k++) {
      const i = this.takePuff(), j = i * 3;
      this.pos[j] = x + (Math.random() - 0.5) * 0.8;
      this.pos[j + 1] = y + Math.random() * 0.3;
      this.pos[j + 2] = z + (Math.random() - 0.5) * 0.8;
      this.vel[j] = (o.vx || 0) + (Math.random() * 2 - 1) * 0.9;
      this.vel[j + 1] = 0.5 + Math.random() * 0.9;
      this.vel[j + 2] = (o.vz || 0) + (Math.random() * 2 - 1) * 0.9;
      const life = (o.life ?? 1.4) * (0.7 + Math.random() * 0.6);
      this.life[i] = this.maxLife[i] = life;
      this.s0[i] = sa * (0.7 + Math.random() * 0.6);
      this.s1[i] = sb * (0.7 + Math.random() * 0.6);
      this.a0[i] = (o.alpha ?? 0.3) * (0.75 + Math.random() * 0.5);
      this.grav[i] = -0.25; // drifts up as it hangs
      const c = this.tmp2.copy(this.tmp).lerp(SNOW_TINT, Math.random() * 0.3);
      this.col[j] = c.r; this.col[j + 1] = c.g; this.col[j + 2] = c.b;
    }
    this.colorDirty = true;
  }

  burst(x, y, z, n, color, power) {
    const c = this.tmp.set(color ?? 0xffffff);
    const white = Math.min(c.r, c.g, c.b) > 0.75;
    this.emit(x, y, z, Math.round(n), white
      ? { color, spread: power, vy: power * 0.5, life: 0.9, puff: 0.35 }
      : { color, spread: power * 0.8, vy: power * 0.7, life: 0.55, puff: 0, sizeMul: 1.5, tint: 0.15 });
  }

  update(dt, camera) {
    this.uniforms.uScale.value = pixelScale();
    const drag = Math.exp(-3.2 * dt), puffDrag = Math.exp(-4.5 * dt);
    const turb = 2.2 * dt;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      const j = i * 3;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.pos[j + 1] = -1e5; this.alpha[i] = 0; continue; }
      const puff = this.s0[i] !== this.s1[i];
      const d = puff ? puffDrag : drag;
      this.vel[j] = this.vel[j] * d + (Math.random() - 0.5) * turb;
      this.vel[j + 1] = this.vel[j + 1] * d - this.grav[i] * dt;
      this.vel[j + 2] = this.vel[j + 2] * d + (Math.random() - 0.5) * turb;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      const t = 1 - this.life[i] / this.maxLife[i]; // 0 -> 1 over life
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * Math.sqrt(t);
      const fadeIn = Math.min(1, t * 12), fadeOut = 1 - t * t;
      this.alpha[i] = this.a0[i] * fadeIn * fadeOut;
    }
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    if (this.colorDirty) { this.colAttr.needsUpdate = true; this.colorDirty = false; }
    if (camera) this.ambient.update(dt, camera);
  }
}

const AMBIENT_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uScale;
  uniform vec3 uCenter;
  uniform vec3 uBox;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec3 p = position;
    p.y -= uTime * (1.4 + aPhase * 1.2);
    p.x += uTime * ${WIND[0].toFixed(2)} + sin(uTime * 0.7 + aPhase * 6.283) * 1.1;
    p.z += uTime * ${WIND[1].toFixed(2)} + cos(uTime * 0.45 + aPhase * 4.0) * 0.8;
    p = mod(p - uCenter + uBox * 0.5, uBox) - uBox * 0.5 + uCenter;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    float dist = -mv.z;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = max(1.0, aSize * uScale * projectionMatrix[1][1] / max(0.1, dist));
    vAlpha = smoothstep(1.2, 4.0, dist) * (1.0 - smoothstep(uBox.x * 0.32, uBox.x * 0.5, dist)) * 0.75;
    vColor = vec3(1.0);
  }`;

export class AmbientSnow {
  constructor(scene) {
    const n = AMBIENT_COUNT, pos = new Float32Array(n * 3), size = new Float32Array(n), phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * AMBIENT_BOX.x;
      pos[i * 3 + 1] = (Math.random() - 0.5) * AMBIENT_BOX.y;
      pos[i * 3 + 2] = (Math.random() - 0.5) * AMBIENT_BOX.z;
      size[i] = 0.07 + Math.pow(Math.random(), 2) * 0.12;
      phase[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    this.uniforms = {
      uTime: { value: 0 }, uScale: { value: pixelScale() },
      uCenter: { value: new THREE.Vector3() }, uBox: { value: AMBIENT_BOX.clone() },
    };
    this.points = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: AMBIENT_VERT, fragmentShader: SOFT_FRAG,
      transparent: true, depthWrite: false,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
    this.fwd = new THREE.Vector3();
  }

  update(dt, camera) {
    this.uniforms.uTime.value += dt;
    this.uniforms.uScale.value = pixelScale();
    camera.getWorldDirection(this.fwd);
    this.uniforms.uCenter.value.copy(camera.position).addScaledVector(this.fwd, AMBIENT_BOX.z * 0.35);
  }
}
