// textures.js: procedural, seamlessly tiling normal maps (snow, pine needles, rock), made once at
// startup on a canvas. No image files, no network.
import * as THREE from 'three';

function rng(seed) {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Value noise that wraps every `cells` cells, sampled on a size x size grid (so it tiles).
function periodicNoise(size, cellsX, cellsY, seed) {
  const r = rng(seed), lat = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < lat.length; i++) lat[i] = r() * 2 - 1;
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cellsY, y0 = Math.floor(fy), ty = fy - y0, v = ty * ty * (3 - 2 * ty);
    const ya = y0 % cellsY, yb = (y0 + 1) % cellsY;
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cellsX, x0 = Math.floor(fx), tx = fx - x0, u = tx * tx * (3 - 2 * tx);
      const xa = x0 % cellsX, xb = (x0 + 1) % cellsX;
      const a = lat[ya * cellsX + xa], b = lat[ya * cellsX + xb];
      const c = lat[yb * cellsX + xa], d = lat[yb * cellsX + xb];
      out[y * size + x] = a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }
  }
  return out;
}

function fbm(size, octaves, seed, aspect = 1) {
  const h = new Float32Array(size * size);
  let amp = 1, cells = 4;
  for (let o = 0; o < octaves; o++) {
    const n = periodicNoise(size, cells, Math.max(1, Math.round(cells * aspect)), seed + o * 101);
    for (let i = 0; i < h.length; i++) h[i] += n[i] * amp;
    amp *= 0.5; cells *= 2;
  }
  return h;
}

// Height field -> tangent-space normal map canvas texture (wrapping central differences).
export function normalTexture(h, size, strength, repeat = 1) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(size, size), d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
      const u = h[((y - 1 + size) % size) * size + x], dn = h[((y + 1) % size) * size + x];
      let nx = (l - r) * strength, ny = (u - dn) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const k = (y * size + x) * 4;
      d[k] = (nx * 0.5 + 0.5) * 255;
      d[k + 1] = (ny * 0.5 + 0.5) * 255;
      d[k + 2] = (nz * 0.5 + 0.5) * 255;
      d[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

// Snow: soft powder lumps + wind-blown ripples (sastrugi) running across the slope.
export function snowNormalMap(size = 512) {
  const base = fbm(size, 6, 11);
  const warp = fbm(size, 3, 23);
  const h = new Float32Array(size * size);
  const RIPPLES = 9; // whole number of ripples per tile so it still wraps
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const t = (y / size + warp[i] * 0.06) * RIPPLES * Math.PI * 2;
      // asymmetric ripple: gentle windward side, sharper lee crest
      const rip = Math.pow(0.5 + 0.5 * Math.sin(t), 2.2);
      const mask = 0.5 + 0.5 * warp[(i + size * 37) % h.length]; // ripples come and go
      h[i] = base[i] * 0.55 + rip * 0.35 * mask;
    }
  }
  return normalTexture(h, size, 6);
}

// Pine needles: streaks running along the cone's V (height) direction, clumped.
export function needleNormalMap(size = 256) {
  const streak = fbm(size, 5, 31, 0.25); // stretched noise: long thin streaks
  const clump = fbm(size, 3, 47);
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = streak[i] * 0.8 + clump[i] * 0.5;
  return normalTexture(h, size, 9);
}

// Rock: craggy, sharp-ish ridges.
export function rockNormalMap(size = 256) {
  const n = fbm(size, 6, 59);
  const h = new Float32Array(size * size);
  for (let i = 0; i < h.length; i++) h[i] = 1 - Math.abs(n[i]); // ridged
  return normalTexture(h, size, 7);
}

// Twinkling glints on snow: injected into a Lambert/Standard material. The glint cells
// change with view angle, so the snow sparkles as you ride past.
export function addSnowSparkle(material, strength = 0.9) {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSparkleWorld;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvSparkleWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vSparkleWorld;
float sparkHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
{
  vec3 toCam = cameraPosition - vSparkleWorld;
  float dist = length(toCam);
  vec3 vd = toCam / dist;
  vec3 cell = floor(vSparkleWorld * 7.0);
  float h = sparkHash(cell + floor(vd * 9.0));
  float glint = smoothstep(0.992, 1.0, h) * (1.0 - smoothstep(10.0, 45.0, dist));
  gl_FragColor.rgb += glint * ${strength.toFixed(2)};
}`);
  };
  material.needsUpdate = true;
}

// Clear lake ice: blue-green depth mottling, flow streaks, white fracture lines and trapped bubbles.
export function iceTexture(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size), d = img.data;
  const deep = fbm(size, 4, 811), streak = fbm(size, 4, 822, 0.25);
  for (let i = 0; i < size * size; i++) {
    const m = deep[i] * 0.5 + 0.5, st = streak[i] * 0.5 + 0.5;
    const k = 0.55 + 0.3 * m + 0.15 * st;
    d[i * 4] = 118 * k + 40 * st; d[i * 4 + 1] = 178 * k + 30 * st; d[i * 4 + 2] = 205 * k + 30 * st; d[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const r = rng(833);
  // fractures (drawn 9x so they wrap across the tile edges)
  const cracks = [];
  for (let n = 0; n < 9; n++) {
    let x = r() * size, y = r() * size, a = r() * Math.PI * 2;
    const pts = [[x, y]];
    for (let k = 0; k < 14 + r() * 16; k++) { a += (r() - 0.5) * 0.9; x += Math.cos(a) * 9; y += Math.sin(a) * 9; pts.push([x, y]); }
    cracks.push({ pts, w: 0.6 + r() * 1.4 });
  }
  for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
    for (const cr of cracks) {
      for (const [col, w] of [['rgba(255,255,255,0.18)', cr.w * 3.5], ['rgba(245,252,255,0.75)', cr.w]]) {
        g.strokeStyle = col; g.lineWidth = w; g.beginPath();
        cr.pts.forEach(([x, y], i) => (i ? g.lineTo(x + ox, y + oy) : g.moveTo(x + ox, y + oy)));
        g.stroke();
      }
    }
  }
  for (let n = 0; n < 160; n++) { // bubbles
    const x = r() * size, y = r() * size, rr = 0.6 + r() * 2.2;
    g.fillStyle = `rgba(240,250,255,${0.25 + r() * 0.45})`;
    g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// greyscale detail map (multiplies vertex / instance colour) from a value array in 0..1
function detailTexture(v, size) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(size, size), d = img.data;
  for (let i = 0; i < size * size; i++) { const g = Math.max(0, Math.min(255, v[i] * 255)); d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = g; d[i * 4 + 3] = 255; }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Running-bond brick: 24 courses x 8 bricks per tile, recessed mortar, per-brick tone variation.
export function brickTextures(size = 512) {
  const rows = 24, cols = 8, rh = size / rows, cw = size / cols, mort = 2.2, r = rng(91);
  const tone = Array.from({ length: rows * cols }, () => 0.72 + r() * 0.2);
  const grit = fbm(size, 4, 17);
  const h = new Float32Array(size * size), v = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / rh), off = row % 2 ? cw / 2 : 0, fy = y - row * rh;
    for (let x = 0; x < size; x++) {
      const xx = (x + off) % size, col = Math.floor(xx / cw), fx = xx - col * cw;
      const e = Math.min(fx, cw - fx, fy, rh - fy);                       // distance to the mortar joint
      const brick = Math.min(1, Math.max(0, (e - mort) / 1.6));           // soft bevel into the joint
      const i = y * size + x, g = grit[i] / 1.875;
      h[i] = brick * (0.85 + g * 0.15);
      v[i] = brick > 0 ? tone[row * cols + col] * (0.9 + g * 0.12) : 0.97;
    }
  }
  const map = detailTexture(v, size), normalMap = normalTexture(h, size, 2.2);
  return { map, normalMap };
}

// Lap siding: 16 boards per tile, each thicker at its bottom edge with a shadow line beneath it,
// and faint horizontal wood grain.
export function clapboardTextures(size = 512) {
  const boards = 16, bh = size / boards;
  const grain = fbm(size, 4, 23, 8);                                       // stretched noise = grain
  const h = new Float32Array(size * size), v = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y % bh) / bh;                                               // 0 at a board's top, 1 at its bottom
    for (let x = 0; x < size; x++) {
      const i = y * size + x, g = grain[i] / 1.875;
      h[i] = 0.25 + 0.75 * fy;
      const shadow = fy < 0.14 ? 0.62 + 0.38 * (fy / 0.14) : 1;           // under the board above
      v[i] = shadow * (0.9 + 0.1 * fy) * (0.93 + g * 0.09);
    }
  }
  const map = detailTexture(v, size), normalMap = normalTexture(h, size, 3.0);
  return { map, normalMap };
}
