// Snowfall Village: a cozy northern small-town Main Street. Brick and clapboard storefronts shoulder
// to shoulder (bakery, diner, general store, hardware...), big glowing shop windows, striped awnings
// and cornices piled with snow, icicles, Christmas lights along every roofline and strung across the
// street, lamp posts with wreaths, benches and potted pines, a WELCOME banner with snowmen at the
// way in, a white church steeple behind the row, the town tree at the far end, and bundled-up locals
// on the sidewalks who wave and then jump and cheer as you pass.
// Each chunk's buildings are batched into a few meshes (vertex-coloured, flat shaded).
import * as THREE from 'three';
import { heightAt, funPathX } from './terrain.js';
import { WORLD } from './config.js';
import { brickTextures, clapboardTextures, snowNormalMap } from './textures.js';

const SETBACK = 10.2;                // street half-width to the building fronts
const BULB_COLS = [0xff4646, 0x3fcf72, 0xffbe3c, 0x4f9dff, 0xf27ad2];
const WARM_COLS = [0xffc77a, 0xffdca6, 0xffd08c];  // classic warm-white strands
// a tasteful mix: each strand is either classic warm white or multicolour (~60 / 40)
const bulbCol = (i, key) => {
  const h = Math.abs(Math.sin(key * 12.9898 + 4.1) * 43758.5453) % 1;
  return h < 0.6 ? WARM_COLS[i % WARM_COLS.length] : BULB_COLS[i % BULB_COLS.length];
};
const SIDING = [0xf3ead2, 0xb9d3e6, 0xf2d98a, 0x9cb89a, 0xe8c9a0, 0xd9e4ea, 0xf7f5ef];
const BRICK = [0xbc6248, 0xa45845, 0xcc7a5a, 0xb06c58]; // a touch bright: the brick texture darkens by ~20%
const TRIM = [0xfaf6ea, 0x2f6b46, 0xb8302a, 0x2c3b5a];
const AWNINGS = [[0xd8332f, 0xfaf6ea], [0x2f6b46, 0xfaf6ea], [0x2c5fa8, 0xfaf6ea], [0xe0a52a, 0xfaf6ea], [0x8a3fd0, 0xfaf6ea]];
const SHOPS = [
  ['BAKERY', '#f6e2c0', '#8a4a2a'], ['DINER', '#b8302a', '#fff4d6'], ['GENERAL STORE', '#2f6b46', '#fff4d6'],
  ['HARDWARE', '#2c3b5a', '#ffd98a'], ['CAFÉ', '#5a3424', '#ffe9c4'], ['BOOKS', '#7a2f4a', '#fff4d6'],
  ['SWEETS', '#ff9ec7', '#7a1f45'], ['TOYS', '#2fb7b0', '#fffbe8'],
];
const ROOF = 0x3c3a44, SNOW = 0xf6f8fc, ICE = 0xd6efff, WOOD = 0x6b4630;
const COATS = [0xd8332f, 0x2f6fd8, 0x2fa65a, 0xf0b429, 0x8a3fd0, 0xff7a3d, 0x1f2a44, 0x2fb7b0];
const HATS = [0xd8332f, 0xf2f2f2, 0x2fa65a, 0xf0b429, 0x2f6fd8, 0xff7be0];

function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Non-indexed triangle soup with per-vertex colour.
const _col = new THREE.Color(), _rgb = new Map();
function rgb(hex) { // cached linear rgb triple per hex colour
  let v = _rgb.get(hex);
  if (!v) { _col.setHex(hex); v = [_col.r, _col.g, _col.b]; _rgb.set(hex, v); }
  return v;
}
class Batch {
  constructor() { this.p = new Float32Array(9 * 4096); this.c = new Float32Array(9 * 4096); this.n = 0; }
  grow(k) {
    if (this.n + k <= this.p.length) return;
    let L = this.p.length * 2; while (L < this.n + k) L *= 2;
    const p = new Float32Array(L), c = new Float32Array(L);
    p.set(this.p); c.set(this.c); this.p = p; this.c = c;
  }
  v(x, y, z, k) { const i = this.n; this.p[i] = x; this.p[i + 1] = y; this.p[i + 2] = z; this.c[i] = k[0]; this.c[i + 1] = k[1]; this.c[i + 2] = k[2]; this.n = i + 3; }
  tri(a, b, c, hex) {
    this.grow(9); const k = rgb(hex);
    this.v(a[0], a[1], a[2], k); this.v(b[0], b[1], b[2], k); this.v(c[0], c[1], c[2], k);
  }
  // a flat strip on a street-facing wall (plane x = const): 2 tris instead of a 12-tri box
  strip(x, y0, y1, z0, z1, hex) {
    this.grow(18); const k = rgb(hex);
    this.v(x, y0, z0, k); this.v(x, y1, z0, k); this.v(x, y1, z1, k);
    this.v(x, y0, z0, k); this.v(x, y1, z1, k); this.v(x, y0, z1, k);
  }
  quad(a, b, c, d, hex) { this.tri(a, b, c, hex); this.tri(a, c, d, hex); }
  box(x0, y0, z0, x1, y1, z1, hex) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    const A = [x0, y0, z0], B = [x1, y0, z0], C = [x1, y0, z1], D = [x0, y0, z1];
    const E = [x0, y1, z0], F = [x1, y1, z0], G = [x1, y1, z1], H = [x0, y1, z1];
    this.quad(E, H, G, F, hex); this.quad(A, B, C, D, hex);
    this.quad(A, E, F, B, hex); this.quad(C, G, H, D, hex);
    this.quad(B, F, G, C, hex); this.quad(D, H, E, A, hex);
  }
  // append a (cached, non-indexed) geometry, scaled and moved
  geo(g, x, y, z, s, hex, sy = s) {
    const P = g.attributes.position.array, k = rgb(hex);
    this.grow(P.length);
    for (let i = 0; i < P.length; i += 3) this.v(x + P[i] * s, y + P[i + 1] * sy, z + P[i + 2] * s, k);
  }
  // a hanging icicle: thin 3-sided spike pointing down
  icicle(x, y, z, len) {
    const r = 0.06, a = [x - r, y, z - r], b = [x + r, y, z - r], c = [x, y, z + r], tip = [x, y - len, z];
    this.tri(a, b, tip, ICE); this.tri(b, c, tip, ICE); this.tri(c, a, tip, ICE);
  }
  geometry(rep = 2) {
    const g = new THREE.BufferGeometry(), P = this.p, n = this.n, uv = new Float32Array((n / 3) * 2), k = 1 / rep;
    for (let t = 0; t < n; t += 9) { // per triangle: project onto the plane facing its dominant normal axis
      const ax = P[t + 3] - P[t], ay = P[t + 4] - P[t + 1], az = P[t + 5] - P[t + 2];
      const bx = P[t + 6] - P[t], by = P[t + 7] - P[t + 1], bz = P[t + 8] - P[t + 2];
      const nx = Math.abs(ay * bz - az * by), ny = Math.abs(az * bx - ax * bz), nz = Math.abs(ax * by - ay * bx);
      for (let j = 0; j < 3; j++) {
        const i = t + j * 3, o = (i / 3) * 2;
        if (nx >= ny && nx >= nz) { uv[o] = P[i + 2] * k; uv[o + 1] = P[i + 1] * k; }
        else if (nz >= ny) { uv[o] = P[i] * k; uv[o + 1] = P[i + 1] * k; }
        else { uv[o] = P[i] * k; uv[o + 1] = P[i + 2] * k; }
      }
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('position', new THREE.BufferAttribute(this.p.slice(0, this.n), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.c.slice(0, this.n), 3));
    g.computeVertexNormals();
    return g;
  }
  get empty() { return this.n === 0; }
}

const SPHERE = new THREE.IcosahedronGeometry(1, 1);            // already non-indexed
const CONE = new THREE.ConeGeometry(1, 1, 8).toNonIndexed();
const CONE4 = new THREE.ConeGeometry(1, 1, 4).toNonIndexed();

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function signTex(text, bg, fg, w = 512, h = 128, font = 'bold 72px Georgia, serif') {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    // shrink the font until the text fits inside the border with padding
    let size = parseInt(font.match(/(\d+)px/)[1], 10);
    const fam = (sz) => font.replace(/\d+px/, sz + 'px');
    g.font = fam(size);
    while (size > 10 && g.measureText(text).width > w - 70) g.font = fam(--size);
    g.fillText(text, w / 2, h / 2 + 4);
  });
}

export class Village {
  constructor() {
    this.cache = new Map();
    this.time = { value: 0 };
    this.houseMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide,
      normalMap: snowNormalMap(256), normalScale: new THREE.Vector2(0.35, -0.35) });
    const brick = brickTextures(), clap = clapboardTextures();
    this.brickMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map: brick.map, normalMap: brick.normalMap, normalScale: new THREE.Vector2(1, -1) });
    this.clapMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, map: clap.map, normalMap: clap.normalMap, normalScale: new THREE.Vector2(0.9, -0.9) });
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.wireMat = new THREE.LineBasicMaterial({ color: 0x2a2630 });
    const soft = (stops) => canvasTex(128, 128, (g) => {
      g.clearRect(0, 0, 128, 128);
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 62);
      for (const [o, c] of stops) gr.addColorStop(o, c);
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    });
    // window light spilling onto the snow: a gentle amber tint that fades to nothing well inside the square
    this.poolMat = new THREE.MeshBasicMaterial({ map: soft([[0, 'rgba(255,170,80,0.55)'], [0.35, 'rgba(255,150,60,0.28)'], [0.7, 'rgba(255,140,50,0.08)'], [1, 'rgba(255,140,50,0)']]),
      transparent: true, depthWrite: false, opacity: 0.45, polygonOffset: true, polygonOffsetFactor: -2 });
    this.haloMat = new THREE.SpriteMaterial({ map: soft([[0, 'rgba(255,200,120,0.9)'], [0.25, 'rgba(255,170,80,0.4)'], [0.6, 'rgba(255,150,60,0.1)'], [1, 'rgba(255,140,50,0)']]),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.7 });
    // a soft coloured glow around every bulb (one additive point cloud per chunk)
    this.bulbGlowMat = new THREE.PointsMaterial({
      map: soft([[0, 'rgba(255,255,255,0.85)'], [0.18, 'rgba(255,255,255,0.4)'], [0.5, 'rgba(255,255,255,0.08)'], [1, 'rgba(255,255,255,0)']]),
      size: 0.95, sizeAttenuation: true, vertexColors: true, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, opacity: 0.75 });
    this.shopMats = SHOPS.map(([t, bg, fg]) => new THREE.MeshBasicMaterial({ map: signTex(t, bg, fg, 640, 128, `bold ${t.length > 9 ? 60 : 76}px Georgia, serif`) }));
    this.welcomeMat = new THREE.MeshBasicMaterial({ map: signTex('WELCOME TO SNOWFALL', '#b8302a', '#fff4d6', 1024, 160, 'bold 84px Georgia, serif'), side: THREE.DoubleSide });
    // bulbs: instanced, twinkling in the vertex shader (no per-frame CPU work)
    this.bulbGeo = new THREE.IcosahedronGeometry(0.075, 1);
    this.bulbMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.bulbMat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.time;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <color_vertex>',
        '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\n  float tw = 0.45 + 0.55 * max(0.0, sin(uTime * 2.6 + float(gl_InstanceID) * 2.17));\n  vColor.rgb *= 0.35 + tw;\n#endif');
    };
    // locals (local +z faces the street): puffy parka torso pinched at the waist (instance colour),
    // dark legs + boots, a big round head with dot eyes and rosy cheeks, knit hat + cuff + pom and a
    // scarf with a tail (instance colour), sleeves ending in darker mittens (instance colour x shade)
    const sph = (r, x, y, z, sy = 1) => new THREE.SphereGeometry(r, 10, 8).scale(1, sy, 1).translate(x, y, z);
    this.coatGeo = mergeVC([[sph(0.27, 0, 0.86, 0, 1.0), 0xffffff], [sph(0.31, 0, 0.55, 0, 0.82), 0xffffff],
      [new THREE.CylinderGeometry(0.255, 0.255, 0.07, 12).translate(0, 0.7, 0), 0xb0b0b0]]); // belt line at the waist
    const leg = (x) => new THREE.CylinderGeometry(0.085, 0.08, 0.36, 7).translate(x, 0.24, 0);
    const boot = (x) => new THREE.BoxGeometry(0.15, 0.12, 0.24).translate(x, 0.06, 0.04);
    this.legGeo = mergeVC([[leg(-0.11), 0x2a2d3a], [leg(0.11), 0x2a2d3a], [boot(-0.11), 0x5a3a28], [boot(0.11), 0x5a3a28]]);
    this.headGeo = mergeVC([[sph(0.25, 0, 1.36, 0), 0xf3cdb0],
      [sph(0.035, -0.085, 1.39, 0.225), 0x1b1b22], [sph(0.035, 0.085, 1.39, 0.225), 0x1b1b22],
      [sph(0.055, -0.14, 1.3, 0.19, 0.7), 0xf29a9a], [sph(0.055, 0.14, 1.3, 0.19, 0.7), 0xf29a9a],
      [sph(0.035, 0, 1.33, 0.25), 0xf0a890]]);
    const dome = new THREE.SphereGeometry(0.265, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.42, 0);
    this.hatGeo = mergeVC([[dome, 0xffffff], [new THREE.CylinderGeometry(0.272, 0.272, 0.11, 12).translate(0, 1.45, 0), 0xdedede],
      [sph(0.095, 0, 1.72, 0), 0xf6f6f6], [new THREE.TorusGeometry(0.2, 0.06, 6, 12).rotateX(Math.PI / 2).translate(0, 1.12, 0), 0xffffff],
      [new THREE.BoxGeometry(0.11, 0.34, 0.05).rotateZ(0.15).translate(0.1, 0.94, 0.27), 0xffffff]]);
    this.armGeo = mergeVC([[new THREE.CylinderGeometry(0.08, 0.075, 0.42, 7).translate(0, -0.2, 0), 0xffffff],
      [sph(0.09, 0, -0.45, 0), 0x6a6a6a]]);                                          // pivot at the shoulder; mitten
    this.coatMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true });
    this.skinMat = this.coatMat;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(0, 0, 0, 'YXZ');
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1); this._c = new THREE.Color();
  }

  reset() { this.cache.clear(); }

  // The whole zone's layout, generated once per zone and seed: Main Street from end to end.
  layout(zone) {
    if (this.cache.has(zone.index)) return this.cache.get(zone.index);
    const r = rng(zone.index * 7919 + WORLD.seed * 31 + 17), pick = (a) => a[Math.floor(r() * a.length)];
    const shops = [], strings = [], lamps = [], people = [], furniture = [];
    const a = zone.from + 62, b = zone.to - 48;
    const entrance = { z: zone.from + 46 }, tree = { z: zone.to - 26, side: r() < 0.5 ? -1 : 1 };
    for (const side of [-1, 1]) {
      let z = a + r() * 3, k = Math.floor(r() * SHOPS.length);
      while (z < b) {
        const w = 5.5 + r() * 4, brick = r() < 0.5, floors = r() < 0.55 ? 2 : 1;
        shops.push({ z: z + w / 2, side, w, d: 8, floors, brick, wall: brick ? pick(BRICK) : pick(SIDING),
          gable: !brick && floors === 1 && r() < 0.5, trim: pick(TRIM), awning: pick(AWNINGS), shop: k++ % SHOPS.length,
          blade: r() < 0.45, wreath: r() < 0.7, lit: r(), roofH: 2.2 + r() * 1.0 });
        const n = r() < 0.85 ? 1 + Math.floor(r() * 3) : 0;
        for (let q = 0; q < n; q++) {
          people.push({ z: z + 0.6 + r() * (w - 1.2), side, off: 6.3 + r() * 1.6, phase: r() * 6.28, rate: 6 + r() * 4,
            coat: pick(COATS), hat: pick(HATS), scale: r() < 0.28 ? 0.55 + r() * 0.12 : 0.88 + r() * 0.22, waver: r() < 0.65 }); // some kids
        }
        z += w + (r() < 0.12 ? 0.5 : 0.04);
      }
    }
    for (let z = a + 10; z < b - 4; z += 19 + r() * 8) strings.push({ z, sag: 0.35 + r() * 0.3 });
    for (let z = a + 4, s = 1; z < b; z += 17 + r() * 6, s = -s) lamps.push({ z, side: s });
    for (let z = a + 12; z < b; z += 13 + r() * 10) furniture.push({ z, side: r() < 0.5 ? -1 : 1, kind: r() < 0.5 ? 'bench' : 'planter' });
    for (let q = 0; q < 6; q++) { // the welcome crowd at the banner
      const side = q % 2 ? 1 : -1;
      people.push({ z: entrance.z - 6 + r() * 14, side, off: 6.5 + r() * 2.5, phase: r() * 6.28, rate: 7 + r() * 3, coat: pick(COATS), hat: pick(HATS), scale: 0.6 + r() * 0.45, waver: true });
    }
    const L = { shops, strings, lamps, people, furniture, entrance, tree, steeple: { z: (a + b) / 2, side: r() < 0.5 ? -1 : 1 } };
    this.cache.set(zone.index, L);
    return L;
  }

  // Build everything whose anchor z falls in [z0, z1) into the chunk.
  build(ch, zone, z0, z1, world) {
    const add = (m) => world.add(ch, m);
    const L = this.layout(zone);
    const H = new Batch(), G = new Batch(), bulbs = [], wire = [], pools = [], signs = [], halos = [];
    const BR = new Batch(), CL = new Batch();
    this.walls = { BR, CL };
    const inChunk = (z) => z >= z0 && z < z1;

    for (const b of L.shops) if (inChunk(b.z)) this.storefront(H, G, bulbs, pools, signs, b);
    for (const f of L.furniture) {
      if (!inChunk(f.z)) continue;
      const x = funPathX(f.z) + f.side * 8.7, y = heightAt(x, f.z);
      if (f.kind === 'bench') {
        H.box(x - 0.25, y + 0.42, f.z - 0.9, x + 0.25, y + 0.5, f.z + 0.9, WOOD);
        H.box(x + f.side * 0.22, y + 0.5, f.z - 0.9, x + f.side * 0.28, y + 0.95, f.z + 0.9, WOOD);
        for (const dz of [-0.75, 0.75]) H.box(x - 0.2, y - 0.1, f.z + dz - 0.04, x + 0.2, y + 0.42, f.z + dz + 0.04, 0x23222a);
        H.box(x - 0.27, y + 0.5, f.z - 0.92, x + 0.22, y + 0.62, f.z + 0.92, SNOW);
      } else {
        H.box(x - 0.55, y - 0.2, f.z - 0.55, x + 0.55, y + 0.6, f.z + 0.55, 0x8e4a3a);
        H.box(x - 0.6, y + 0.6, f.z - 0.6, x + 0.6, y + 0.72, f.z + 0.6, SNOW);
        world.addTree(ch, x, f.z, 0.42);
      }
    }
    if (inChunk(L.steeple.z)) this.steeple(H, G, bulbs, funPathX(L.steeple.z) + L.steeple.side * (SETBACK + 17), L.steeple.z, L.steeple.side);
    if (inChunk(L.tree.z)) this.townTree(H, G, bulbs, pools, funPathX(L.tree.z) + L.tree.side * 6, L.tree.z);
    for (const s of L.strings) {
      if (!inChunk(s.z)) continue;
      this.lightString(bulbs, wire, funPathX(s.z) - SETBACK + 0.2, funPathX(s.z) + SETBACK - 0.2, s.z, 7.6, s.sag);
    }
    for (const l of L.lamps) {
      if (!inChunk(l.z)) continue;
      const x = funPathX(l.z) + l.side * 7.8, y = heightAt(x, l.z), iron = 0x23222a;
      H.box(x - 0.08, y - 0.3, l.z - 0.08, x + 0.08, y + 3.2, l.z + 0.08, iron);
      H.box(x - 0.14, y - 0.3, l.z - 0.14, x + 0.14, y + 0.4, l.z + 0.14, iron);
      H.box(x - 0.2, y + 3.2, l.z - 0.2, x + 0.2, y + 3.28, l.z + 0.2, iron);
      G.box(x - 0.16, y + 3.28, l.z - 0.16, x + 0.16, y + 3.68, l.z + 0.16, 0xffb04a);
      halos.push([x, y + 3.48, l.z]);
      H.box(x - 0.24, y + 2.3, l.z - 0.24, x + 0.24, y + 2.72, l.z + 0.24, 0x1f6b3a);  // wreath on the post
      H.box(x - 0.26, y + 2.22, l.z - 0.06, x + 0.26, y + 2.36, l.z + 0.06, 0xd8332f);
      H.geo(CONE4, x, y + 3.86, l.z, 0.3, iron, 0.36);
      H.geo(CONE4, x, y + 3.92, l.z, 0.27, SNOW, 0.3);
            pools.push([x, y, l.z, 6]);
    }
    if (inChunk(L.entrance.z)) this.entrance(H, G, bulbs, wire, pools, signs, L.entrance);

    if (!H.empty) { const m = add(new THREE.Mesh(H.geometry(), this.houseMat)); m.receiveShadow = true; m.userData.noShadow = true; ch.geos.push(m.geometry); }
    for (const [B, mat, rep] of [[BR, this.brickMat, 2], [CL, this.clapMat, 2.56]]) {
      if (B.empty) continue;
      const m = add(new THREE.Mesh(B.geometry(rep), mat)); m.receiveShadow = true; m.userData.noShadow = true; ch.geos.push(m.geometry);
    }
    if (!G.empty) { const m = add(new THREE.Mesh(G.geometry(), this.glowMat)); m.userData.noShadow = true; ch.geos.push(m.geometry); }
    if (wire.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
      add(new THREE.LineSegments(g, this.wireMat)).userData.noShadow = true; ch.geos.push(g);
    }
    if (bulbs.length) {
      const im = new THREE.InstancedMesh(this.bulbGeo, this.bulbMat, bulbs.length);
      bulbs.forEach(([x, y, z, col], i) => { im.setMatrixAt(i, this._m.makeTranslation(x, y, z)); im.setColorAt(i, this._c.setHex(col)); });
      im.frustumCulled = false; im.userData.noShadow = true;
      add(im); ch.instanced.push(im);
      const pos = new Float32Array(bulbs.length * 3), col = new Float32Array(bulbs.length * 3);
      bulbs.forEach(([x, y, z, c], i) => { pos.set([x, y, z], i * 3); this._c.setHex(c); col.set([this._c.r, this._c.g, this._c.b], i * 3); });
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); gg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const glow = add(new THREE.Points(gg, this.bulbGlowMat)); glow.renderOrder = 2; glow.userData.noShadow = true; ch.geos.push(gg);
    }
    for (const [x, y, z] of halos) { // soft warm glow around each lantern
      const sp = add(new THREE.Sprite(this.haloMat)); sp.position.set(x, y, z); sp.scale.set(2.6, 2.6, 1); sp.userData.noShadow = true;
    }
    for (const [x, y, z, rr] of pools) { // warm light on the snow (soft amber tint)
      const g = new THREE.PlaneGeometry(rr * 2, rr * 2).rotateX(-Math.PI / 2).translate(x, y + 0.06, z);
      const m = add(new THREE.Mesh(g, this.poolMat)); m.renderOrder = 1; m.userData.noShadow = true; ch.geos.push(g);
    }
    for (const [mat, w, h, x, y, z, yaw] of signs) {
      const g = new THREE.PlaneGeometry(w, h); ch.geos.push(g);
      const m = add(new THREE.Mesh(g, mat)); m.position.set(x, y, z); m.rotation.y = yaw; m.userData.noShadow = true;
    }

    const ppl = L.people.filter((p) => inChunk(p.z));
    if (ppl.length) {
      const n = ppl.length;
      const coats = new THREE.InstancedMesh(this.coatGeo, this.coatMat, n);
      const heads = new THREE.InstancedMesh(this.headGeo, this.skinMat, n);
      const legs = new THREE.InstancedMesh(this.legGeo, this.skinMat, n);
      const hats = new THREE.InstancedMesh(this.hatGeo, this.coatMat, n);
      const arms = new THREE.InstancedMesh(this.armGeo, this.coatMat, n * 2);
      const list = ppl.map((p, i) => {
        const x = funPathX(p.z) + p.side * p.off, y = heightAt(x, p.z);
        coats.setColorAt(i, this._c.setHex(p.coat)); hats.setColorAt(i, this._c.setHex(p.hat));
        arms.setColorAt(i * 2, this._c.setHex(p.coat)); arms.setColorAt(i * 2 + 1, this._c.setHex(p.coat));
        return { ...p, x, y, yaw: -p.side * Math.PI / 2 };
      });
      for (let i = 0; i < n; i++) { heads.setColorAt(i, this._c.setHex(0xffffff)); legs.setColorAt(i, this._c.setHex(0xffffff)); }
      for (const m of [coats, heads, hats, arms, legs]) { m.frustumCulled = false; m.userData.noShadow = true; add(m); ch.instanced.push(m); }
      ch.villagers = { list, coats, heads, hats, arms, legs, cheer: new Float32Array(n) };
      this.pose(ch.villagers, 0, -1e9);
    }
  }

  lightString(bulbs, wire, xa, xb, z, h, sag) {
    const ya = heightAt(xa, z) + h, yb = heightAt(xb, z) + h, n = 28;
    let prev = null;
    for (let i = 0; i <= n; i++) {
      const u = i / n, x = xa + (xb - xa) * u, y = ya + (yb - ya) * u - sag * 4 * u * (1 - u);
      if (i > 0 && i < n) bulbs.push([x, y - 0.1, z, bulbCol(i, z)]);
      if (prev) wire.push(...prev, x, y, z);
      prev = [x, y, z];
    }
  }

  // The way in: a timber welcome arch with a banner and lights, a big decorated tree and snowmen.
  entrance(H, G, bulbs, wire, pools, signs, e) {
    const z = e.z, cx = funPathX(z), xa = cx - 9, xb = cx + 9, ya = heightAt(xa, z), yb = heightAt(xb, z);
    for (const [x, y] of [[xa, ya], [xb, yb]]) {
      H.box(x - 0.3, y - 0.4, z - 0.3, x + 0.3, y + 6.4, z + 0.3, WOOD);
      H.box(x - 0.42, y + 6.4, z - 0.42, x + 0.42, y + 6.7, z + 0.42, SNOW);
    }
    const yTop = Math.max(ya, yb) + 5.6;
    H.box(xa, yTop, z - 0.25, xb, yTop + 0.45, z + 0.25, WOOD);                    // beam
    H.box(xa - 0.4, yTop + 0.45, z - 0.35, xb + 0.4, yTop + 0.75, z + 0.35, SNOW);  // snow on the beam
    for (let x = xa + 0.6; x < xb; x += 0.75) H.icicle(x, yTop, z + 0.2, 0.25 + ((x * 7.3) % 1) * 0.45);
    signs.push([this.welcomeMat, 9.5, 1.5, cx, yTop - 0.9, z - 0.3, Math.PI]); // faces the rider (who comes from -z)
    for (let i = 0; i <= 24; i++) bulbs.push([xa + (xb - xa) * (i / 24), yTop - 0.05, z - 0.3, WARM_COLS[i % WARM_COLS.length]]);
    this.snowman(H, cx - 12, z + 5);
    this.snowman(H, cx + 11.5, z - 8);
  }

  // The town Christmas tree at the far end of Main Street.
  townTree(H, G, bulbs, pools, tx, tz) {
    const ty = heightAt(tx, tz);
    H.box(tx - 1.6, ty - 0.3, tz - 1.6, tx + 1.6, ty + 0.5, tz + 1.6, 0x8e4a3a);   // brick planter
    H.box(tx - 1.7, ty + 0.5, tz - 1.7, tx + 1.7, ty + 0.65, tz + 1.7, SNOW);
    H.box(tx - 0.3, ty + 0.5, tz - 0.3, tx + 0.3, ty + 1.6, tz + 0.3, WOOD);
    const tiers = [[3.2, 3.4, 1.4], [2.6, 3.0, 3.5], [1.9, 2.6, 5.4], [1.1, 2.2, 7.1]];
    for (const [rad, hh, y0] of tiers) {
      H.geo(CONE, tx, ty + y0 + hh / 2, tz, rad, 0x1f5a3a, hh);
      H.geo(CONE, tx, ty + y0 + hh * 0.72, tz, rad * 0.62, SNOW, hh * 0.45);
    }
    for (let i = 0; i < 80; i++) { // ornaments spiralling up
      const u = i / 80, ang = u * Math.PI * 2 * 6, rad = 3.2 * (1 - u) + 0.4, y = ty + 1.7 + u * 7.2;
      bulbs.push([tx + Math.cos(ang) * rad, y, tz + Math.sin(ang) * rad, BULB_COLS[i % BULB_COLS.length]]);
    }
    G.geo(CONE4, tx, ty + 9.95, tz, 0.5, 0xffd34a, 0.75);  // star
    G.geo(CONE4, tx, ty + 9.5, tz, 0.5, 0xffd34a, -0.75);
    pools.push([tx, ty, tz, 8]);
    for (const [dx, dz, col] of [[1.9, 0.6, 0xd8332f], [-1.7, 1.2, 0x2f6fd8], [0.6, -1.9, 0xf0b429]]) { // presents
      H.box(tx + dx - 0.35, ty + 0.65, tz + dz - 0.35, tx + dx + 0.35, ty + 1.25, tz + dz + 0.35, col);
      H.box(tx + dx - 0.37, ty + 0.9, tz + dz - 0.06, tx + dx + 0.37, ty + 1.0, tz + dz + 0.06, 0xfaf6ea);
    }
  }

  snowman(H, x, z) {
    const y = heightAt(x, z), face = x > 0 ? -1 : 1; // roughly toward the street
    H.geo(SPHERE, x, y + 0.55, z, 0.7, SNOW);
    H.geo(SPHERE, x, y + 1.45, z, 0.5, SNOW);
    H.geo(SPHERE, x, y + 2.15, z, 0.36, SNOW);
    H.box(x - 0.3, y + 2.42, z - 0.3, x + 0.3, y + 2.5, z + 0.3, 0x1b1b22);          // hat brim
    H.box(x - 0.2, y + 2.5, z - 0.2, x + 0.2, y + 2.9, z + 0.2, 0x1b1b22);
    H.box(x - 0.21, y + 2.52, z - 0.21, x + 0.21, y + 2.6, z + 0.21, 0xd8332f);      // hat band
    H.box(x - 0.38, y + 1.8, z - 0.38, x + 0.38, y + 1.92, z + 0.38, 0xd8332f);      // scarf
    const fx = x + face * 0.34;
    H.box(fx, y + 2.12, z - 0.04, fx + face * 0.32, y + 2.2, z + 0.04, 0xff8a2a);   // carrot
    for (const dz of [-0.12, 0.12]) H.box(fx - face * 0.02, y + 2.27, z + dz - 0.035, fx + face * 0.03, y + 2.34, z + dz + 0.035, 0x1b1b22);
    for (const by of [1.3, 1.5, 1.7]) H.box(x + face * 0.48, y + by, z - 0.04, x + face * 0.52, y + by + 0.08, z + 0.04, 0x1b1b22);
  }

  // A Main Street storefront, shoulder to shoulder with its neighbours: brick or clapboard, one or
  // two storeys, parapet (or a little gable), big glowing shop windows, striped awning with snow,
  // a sign over the awning, maybe a hanging blade sign, lights along the cornice.
  storefront(H, G, bulbs, pools, signs, b) {
    const cx = funPathX(b.z), s = b.side, out = -s;
    const xf = cx + s * SETBACK, xb = xf + s * b.d, x0 = Math.min(xf, xb), x1 = Math.max(xf, xb);
    const z0 = b.z - b.w / 2, z1 = b.z + b.w / 2, zm = b.z;
    const gC = heightAt(xf, zm), gMin = Math.min(heightAt(x0, z0), heightAt(x1, z1), heightAt(x0, z1), heightAt(x1, z0), gC);
    const top = gC + 4.6 + (b.floors - 1) * 3.3, fx = xf + out * 0.05;
    const lit = (k) => ((b.lit * 7 + k * 0.37) % 1) < 0.75;
    const W = b.brick ? this.walls.BR : this.walls.CL;                // textured brick / lap-siding walls
    W.box(x0, gMin - 0.5, z0, x1, top, z1, b.wall);
    for (const zc of [z0 + 0.12, z1 - 0.12]) H.box(xf, gC, zc - 0.13, fx + out * 0.04, top, zc + 0.13, b.brick ? shade(b.wall, 0.8) : 0xfaf6ea); // pilasters
    // roofline: parapet + cornice with snow, or a small gable
    if (b.gable) {
      const yr = top + b.roofH, o = 0.5, X0 = x0 - o, X1 = x1 + o, Z0 = z0 - o, Z1 = z1 + o, ye = top - o * (b.roofH / (b.w / 2)), t = 0.45;
      for (const x of [x0, x1]) W.tri([x, top, z0], [x, top, z1], [x, yr, zm], b.wall);
      H.quad([X0, ye, Z0], [X1, ye, Z0], [X1, yr, zm], [X0, yr, zm], ROOF);
      H.quad([X0, yr, zm], [X1, yr, zm], [X1, ye, Z1], [X0, ye, Z1], ROOF);
      H.quad([X0, ye + t, Z0], [X1, ye + t, Z0], [X1, yr + t, zm], [X0, yr + t, zm], SNOW);
      H.quad([X0, yr + t, zm], [X1, yr + t, zm], [X1, ye + t, Z1], [X0, ye + t, Z1], SNOW);
      for (const X of [X0, X1]) {
        H.quad([X, ye, Z0], [X, yr, zm], [X, yr + t, zm], [X, ye + t, Z0], SNOW);
        H.quad([X, yr, zm], [X, ye, Z1], [X, ye + t, Z1], [X, yr + t, zm], SNOW);
      }
      const X = xf + out * (o - 0.02);
      for (let i = 0; i <= 16; i++) {
        const u = i / 16, z = Z0 + (Z1 - Z0) * u, y = (u < 0.5 ? ye + (yr - ye) * (u * 2) : yr - (yr - ye) * ((u - 0.5) * 2)) - 0.12;
        bulbs.push([X, y, z, bulbCol(i, b.z)]);
      }
    } else {
      const pt = top + 0.7;
      W.box(xf, top, z0, xf + s * 0.35, pt, z1, b.wall);                                            // parapet
      H.box(xf + s * 0.1, top - 0.35, z0 - 0.02, fx + out * 0.35, top - 0.05, z1 + 0.02, b.trim);    // cornice
      H.box(xf + s * 0.1, top - 0.05, z0, fx + out * 0.4, top + 0.18, z1, SNOW);
      H.box(xf + s * 0.4, pt, z0, fx + out * 0.12, pt + 0.32, z1, SNOW);                              // snow on the parapet
      for (let x = z0 + 0.25; x < z1; x += 0.5) H.icicle(fx + out * 0.37, top - 0.36, x, 0.15 + ((x * 4.3) % 1) * 0.35);
      for (let i = 0; i <= Math.round(b.w / 0.45); i++) bulbs.push([fx + out * 0.42, top - 0.42, z0 + 0.1 + (b.w - 0.2) * (i / Math.round(b.w / 0.45)), bulbCol(i, b.z + 7)]);
    }
    if (b.floors === 2) { // upper floor: band + 3 windows with sills
      H.box(xf, gC + 4.55, z0, fx + out * 0.12, gC + 4.75, z1, b.trim);
      for (let k = 0; k < 3; k++) {
        const zc = z0 + b.w * (0.2 + 0.3 * k), yc = gC + 6.2;
        H.box(xf, yc - 0.75, zc - 0.5, fx + out * 0.03, yc + 0.75, zc + 0.5, 0xfaf6ea);
        G.box(fx + out * 0.03, yc - 0.65, zc - 0.4, fx + out * 0.05, yc + 0.65, zc + 0.4, lit(k) ? 0xf2a446 : 0x34405e);
        H.box(fx + out * 0.05, yc - 0.03, zc - 0.4, fx + out * 0.07, yc + 0.03, zc + 0.4, 0xfaf6ea);
        H.box(xf, yc - 0.92, zc - 0.58, fx + out * 0.2, yc - 0.75, zc + 0.58, SNOW);                 // snowy sill
      }
    }
    // ground floor: kick plates, big glowing windows with mullions, door with a wreath
    const wy0 = gC + 0.6, wy1 = gC + 2.85;
    for (const [za, zb] of [[z0 + 0.4, zm - 0.75], [zm + 0.75, z1 - 0.4]]) {
      if (zb - za < 0.6) continue;
      H.box(xf, gC, za - 0.1, fx + out * 0.04, wy0, zb + 0.1, shade(b.trim, 0.7));
      H.box(xf, wy0 - 0.08, za - 0.1, fx + out * 0.03, wy1 + 0.1, zb + 0.1, 0xfaf6ea);
      G.box(fx + out * 0.03, wy0, za, fx + out * 0.05, wy1, zb, (b.lit + za) % 1 < 0.5 ? 0xf09a3a : 0xf4ad4e);
      for (let zz = za + 1.0; zz < zb - 0.3; zz += 1.0) H.box(fx + out * 0.05, wy0, zz - 0.03, fx + out * 0.07, wy1, zz + 0.03, 0xfaf6ea);
      H.box(fx + out * 0.05, wy0 + 1.6, za, fx + out * 0.07, wy0 + 1.66, zb, 0xfaf6ea);
    }
    H.box(xf, gC, zm - 0.6, fx + out * 0.03, gC + 2.5, zm + 0.6, b.trim === 0xfaf6ea ? 0xb8302a : b.trim);
    G.box(fx + out * 0.03, gC + 1.3, zm - 0.35, fx + out * 0.04, gC + 2.2, zm + 0.35, 0xf4ad4e);
    if (b.wreath) {
      H.box(fx + out * 0.04, gC + 1.45, zm - 0.27, fx + out * 0.12, gC + 1.99, zm + 0.27, 0x1f6b3a);
      H.box(fx + out * 0.12, gC + 1.38, zm - 0.07, fx + out * 0.14, gC + 1.56, zm + 0.07, 0xd8332f);
    }
    // striped awning sloping out over the sidewalk, snow along its top, a scalloped valance
    const ay0 = gC + 3.25, ay1 = gC + 2.75, ad = 1.4, [ca, cb] = b.awning, n = Math.max(4, Math.round(b.w / 0.5));
    for (let i = 0; i < n; i++) {
      const za = z0 + 0.2 + (b.w - 0.4) * (i / n), zb = z0 + 0.2 + (b.w - 0.4) * ((i + 1) / n), col = i % 2 ? cb : ca;
      H.quad([fx, ay0, za], [fx, ay0, zb], [fx + out * ad, ay1, zb], [fx + out * ad, ay1, za], col);
      H.quad([fx + out * ad, ay1, za], [fx + out * ad, ay1, zb], [fx + out * ad, ay1 - 0.28, zb], [fx + out * ad, ay1 - 0.28, za], col);
    }
    H.quad([fx, ay0 + 0.14, z0 + 0.15], [fx, ay0 + 0.14, z1 - 0.15], [fx + out * ad * 0.6, ay0 + 0.14 - 0.3, z1 - 0.15], [fx + out * ad * 0.6, ay0 + 0.14 - 0.3, z0 + 0.15], SNOW);
    // sign over the awning, maybe a hanging blade sign
    signs.push([this.shopMats[b.shop], Math.min(b.w - 1.0, 5.2), 0.72, fx + out * 0.06, gC + 3.85, zm, out > 0 ? Math.PI / 2 : -Math.PI / 2]);
    if (b.blade && b.floors === 2) {
      const bz = z1 - 0.7, by = gC + 5.2;
      H.box(fx, by + 0.75, bz - 0.03, fx + out * 1.25, by + 0.8, bz + 0.03, 0x23222a);             // bracket
      G.box(fx + out * 0.3, by - 0.15, bz - 0.06, fx + out * 1.2, by + 0.7, bz + 0.06, AWNINGS[b.shop % AWNINGS.length][0]);
      H.box(fx + out * 0.28, by + 0.7, bz - 0.09, fx + out * 1.22, by + 0.82, bz + 0.09, SNOW);
    }
    pools.push([xf + out * 2.2, gC, zm, 4.2]);
  }

  // The white church steeple standing up behind the row of shops.
  steeple(H, G, bulbs, tx, tz, s) {
    const ty = heightAt(tx, tz), white = 0xf7f5ef, w = 1.5;
    H.box(tx - 4, ty - 0.5, tz - 6, tx + 4, ty + 8, tz + 6, white);                               // nave
    H.box(tx - 4.4, ty + 8, tz - 6.4, tx + 4.4, ty + 8.4, tz + 6.4, SNOW);
    H.box(tx - w, ty + 8, tz - w, tx + w, ty + 14, tz + w, white);                                // tower
    G.box(tx - w - 0.01, ty + 11.6, tz - 0.55, tx + w + 0.01, ty + 13, tz + 0.55, 0xf2a446);      // lit belfry
    H.box(tx - w - 0.2, ty + 14, tz - w - 0.2, tx + w + 0.2, ty + 14.3, tz + w + 0.2, SNOW);
    H.geo(CONE4, tx, ty + 14.3 + 3.2, tz, w * 1.35, 0x3c3a44, 6.4);
    H.geo(CONE4, tx, ty + 14.3 + 1.6, tz, w * 1.45, SNOW, 3.2);
    H.box(tx - 0.06, ty + 20.4, tz - 0.06, tx + 0.06, ty + 21.6, tz + 0.06, 0xd9b44a);
    H.box(tx - 0.06, ty + 21.0, tz - 0.38, tx + 0.06, ty + 21.12, tz + 0.38, 0xd9b44a);
    for (let i = 0; i <= 10; i++) bulbs.push([tx - s * (w + 0.05), ty + 13.9, tz - w + 2 * w * (i / 10), WARM_COLS[i % WARM_COLS.length]]);
  }

  // wave (some), cheer when the rider is close: both arms up and a hop
  pose(v, time, playerZ, dt = 0) {
    const { list, coats, heads, hats, arms, legs, cheer } = v, M = this._m, Q = this._q, E = this._e, P = this._p, S = this._s;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const near = Math.abs(p.z - playerZ) < 25 ? 1 : 0;
      cheer[i] += (near - cheer[i]) * Math.min(1, dt * 5);
      const c = cheer[i], hop = c * Math.abs(Math.sin(time * 9 + p.phase)) * 0.35;
      S.setScalar(p.scale);
      E.set(0, p.yaw, 0); Q.setFromEuler(E);
      P.set(p.x, p.y + hop, p.z);
      M.compose(P, Q, S);
      coats.setMatrixAt(i, M); heads.setMatrixAt(i, M); hats.setMatrixAt(i, M); legs.setMatrixAt(i, M);
      const wave = p.waver ? 2.5 + 0.45 * Math.sin(time * p.rate + p.phase) : 0.25 + 0.1 * Math.sin(time * 2 + p.phase);
      const cheerA = 2.75 + 0.3 * Math.sin(time * 12 + p.phase);
      const aR = wave * (1 - c) + cheerA * c, aL = 0.22 * (1 - c) + cheerA * c;
      const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
      for (const [k, side, ang] of [[0, 1, aL], [1, -1, aR]]) {
        const sx = side * 0.31 * p.scale, shY = 1.0 * p.scale;
        P.set(p.x + sx * cy, p.y + hop + shY, p.z - sx * sy);
        E.set(0, p.yaw, side * ang); Q.setFromEuler(E);
        M.compose(P, Q, S);
        arms.setMatrixAt(i * 2 + k, M);
      }
    }
    for (const m of [coats, heads, hats, arms, legs]) m.instanceMatrix.needsUpdate = true;
  }

  update(chunks, dt, playerZ, time) {
    this.time.value = time;
    for (const ch of chunks.values()) {
      if (!ch.villagers) continue;
      const v = ch.villagers, z = v.list[0].z;
      if (z < playerZ - 70 || z > playerZ + 160) continue; // only animate the ones you can see
      this.pose(v, time, playerZ, dt);
    }
  }
}

function shade(hex, k) { return new THREE.Color(hex).multiplyScalar(k).getHex(); }

// merge geometries, painting each a flat vertex colour: [[geometry, hex], ...]
function mergeVC(list) {
  const parts = list.map(([g, hex]) => [g.index ? g.toNonIndexed() : g, rgb(hex)]);
  let n = 0; for (const [g] of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const [g, k] of parts) {
    const c = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    for (let i = 0; i < c; i++) col.set(k, (o + i) * 3);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
