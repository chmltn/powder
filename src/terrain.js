// terrain.js: the analytic slope h(x, z) plus chunked, recycled terrain meshes.
// Forward/downhill is +z. Everything (player, objects, camera) samples heightAt().
import * as THREE from 'three';
import { WORLD, SECTIONS, ZONES, ZONE_START, OPENING_PATH, densityAt, resetZones, zoneAt } from './config.js';
import { snowNormalMap, addSnowSparkle, iceTexture } from './textures.js';

// ---------- deterministic hashing / rng ----------
export function hash(a, b, salt = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul((salt + WORLD.seed) | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// mulberry32 seeded from (a, b, seed)
export function makeRng(a, b = 0) {
  let t = Math.floor(hash(a, b, 991) * 4294967296) >>> 0;
  return function () {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// smooth value noise in [-1, 1]
function vnoise(x, z, salt) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi, salt), b = hash(xi + 1, zi, salt);
  const c = hash(xi, zi + 1, salt), d = hash(xi + 1, zi + 1, salt);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 2 - 1;
}

const smoothstep = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

// ---------- corridor ----------
export function centerX(z) {
  return 38 * Math.sin(z * 0.0021) + 16 * Math.sin(z * 0.0053 + 1.3);
}

// The fun path: the single line the orbs follow. It weaves, runs over every kicker, threads the
// slalom gaps and the forest cut. Phase is continuous across zones; lateral slope is capped so it
// stays followable at speed.
let _fpZ = NaN, _fpV = 0, _chZ = NaN, _chV = 0;
export function funPathX(z) {
  if (z !== _fpZ) { _fpV = funPathXRaw(z); _fpZ = z; }
  return _fpV;
}
function funPathXRaw(z) {
  const zone = zoneAt(z), H = corridorHalfAt(z);
  // amplitude a path shape allows here: a share of the corridor, capped so lateral slope <= ~0.42
  const shapeA = (amp, harm, maxA, wl, slope = 0.3) =>
    Math.min(amp * H, maxA ?? Infinity, (slope * wl) / (2 * Math.PI * ((1 - harm) + harm * 2.3)));
  let ph, A, harm;
  if (!zone) {
    const first = zoneAt(ZONE_START), o = OPENING_PATH;
    ph = first.phase0 + ((z - ZONE_START) * 2 * Math.PI) / o.wl;
    harm = o.harm;
    A = shapeA(o.amp, o.harm, undefined, o.wl) * smoothstep(60, 200, z); // dead straight at the start
  } else {
    // blend shape AND amplitude in from the previous zone over 60 m, so the line never jumps
    const S = zone.shape, P = zone.prevShape, k = smoothstep(0, 60, z - zone.from);
    ph = zone.phase0 + ((z - zone.from) * 2 * Math.PI) / zone.wl;
    harm = P.harm + (S.harm - P.harm) * k;
    A = shapeA(P.amp, P.harm, P.maxA, P.wl, P.slope) * (1 - k) + shapeA(S.amp, S.harm, S.maxA, S.wl, S.slope) * k;
  }
  return centerX(z) + A * ((1 - harm) * Math.sin(ph) + harm * Math.sin(ph * 2.3 + 1.7));
}

// Half-width of the rideable floor: narrows into gullies, opens into bowls (lakes are always wide).
export function corridorHalfAt(z) {
  if (z !== _chZ) { _chV = corridorHalfRaw(z); _chZ = z; }
  return _chV;
}
function corridorHalfRaw(z) {
  const v = vnoise(z * 0.0045, 0.5, 61) * 0.65 + vnoise(z * 0.011, 3.5, 62) * 0.35; // [-1, 1]
  let w = Math.max(WORLD.corridorMin, WORLD.corridorHalf + v * WORLD.corridorVary);
  const zone = zoneAt(z);
  if (zone && ZONES[zone.type].lake) w = Math.max(w, 30 + 26 * zoneFade(zone, z, 90));
  if (zone && ZONES[zone.type].village) w = Math.max(w, 36 * zoneFade(zone, z, 50) + w * (1 - zoneFade(zone, z, 50)));
  return w;
}

// 0 at a zone's edges, 1 inside, easing over `ramp` metres (so shaped zones blend seamlessly)
function zoneFade(zone, z, ramp = 60) {
  return smoothstep(zone.from, zone.from + ramp, z) * (1 - smoothstep(zone.to - ramp, zone.to, z));
}

// ---------- shaped zones: ridge, crevasses, creek, lake ----------
const RIDGE_TOP = 7, RIDGE_DROP = 20, CREEK_HALF = 5, CREVASSE_DEPTH = 34;
export const CREVASSE_REACH = 26; // slots run this far past the corridor edge, well up the banks
const slotCache = new Map();
export const ridgeTop = (zone) => RIDGE_TOP - 2.2 * zone.prog; // half-width of the flat spine: 7 m -> ~4.8 m
// crevasse slots for a zone: a few across-the-run trenches; the first ones have a bridge on the path
function slotsFor(zone) {
  if (slotCache.has(zone.index)) return slotCache.get(zone.index);
  const out = [];
  let z = zone.from + 70, n = 0;
  while (z < zone.to - 50) {
    const r1 = hash(zone.index, n, 401), r2 = hash(zone.index, n, 402);
    const hw = Math.min(4.5 + zone.prog * 1.5, 2.0 + zone.prog * 1.2 + n * 0.45 + r1 * 0.6); // 4 m -> ~12 m wide
    out.push({ z, hw, tilt: (r2 - 0.5) * 0.2, bridge: false });
    z += 55 + r1 * 25 + hw * 2;
    n++;
  }
  slotCache.set(zone.index, out);
  return out;
}
// crevasse slots whose centre line lies in [z0, z1) (for building their walls and lips)
export function slotsIn(z0, z1) {
  const out = [], seen = new Set();
  for (const z of [z0, (z0 + z1) / 2, z1]) {
    const zone = zoneAt(z);
    if (!zone || seen.has(zone.index) || !ZONES[zone.type].crevasse) continue;
    seen.add(zone.index);
    for (const s of slotsFor(zone)) if (s.z >= z0 && s.z < z1) out.push(s);
  }
  return out;
}
// how deep the crevasse cuts at (x, z) (0 outside any slot)
// The launch ramp in front of each gap: rises over RAMP_LEN to RAMP_H right at the near lip, across
// the whole run, so you can't miss it. At normal speed it throws you clean over; arrive slow and you drop in.
const RAMP_LEN = 11, RAMP_H = 2.4;
export function rampAt(x, z) {
  const zone = zoneAt(z);
  if (!zone || !ZONES[zone.type].crevasse) return 0;
  const cx = centerX(z), span = corridorHalfAt(z) + CREVASSE_REACH;
  if (Math.abs(x - cx) > span + 4) return 0;
  for (const s of slotsFor(zone)) {
    const lip = s.z + (x - cx) * s.tilt - s.hw;     // near rim of the gap
    const u = (z - (lip - RAMP_LEN)) / RAMP_LEN;
    if (u <= 0 || u > 1.05) continue;
    const across = smoothstep(span + 4, span - 4, Math.abs(x - cx));
    return RAMP_H * Math.pow(Math.min(1, u), 1.6) * across;
  }
  return 0;
}
export function slotDepthAt(x, z) {
  const zone = zoneAt(z);
  if (!zone || !ZONES[zone.type].crevasse) return 0;
  const cx = centerX(z), span = corridorHalfAt(z) + CREVASSE_REACH;
  if (Math.abs(x - cx) > span + 4) return 0;
  for (const s of slotsFor(zone)) {
    const dz = z - (s.z + (x - cx) * s.tilt);
    if (Math.abs(dz) > s.hw + 1) continue;
    const across = smoothstep(span + 4, span - 4, Math.abs(x - cx));     // slots end before the banks
    let d = CREVASSE_DEPTH * smoothstep(s.hw, s.hw - 0.7, Math.abs(dz)) * across;
    if (s.bridge) d *= smoothstep(2.6, 4.2, Math.abs(x - funPathX(s.z)));  // a snow bridge on the path
    return d;
  }
  return 0;
}
// ice: the creek's channel and the whole lake floor (0..1)
// Ice outline at z: the [l, r] span of the creek ribbon / oval lake (plus the creek's mouth), or null.
// Hard-edged: the ice sheet mesh traces exactly these edges and sits ICE_DROP below the snow.
export const ICE_DROP = 0.45;
let _ieZ = NaN, _ieV = null;
export function iceEdges(z) {
  if (z === _ieZ) return _ieV;
  _ieZ = z; _ieV = iceEdgesRaw(z);
  return _ieV;
}
function iceEdgesRaw(z) {
  const zone = zoneAt(z);
  if (!zone) return null;
  const def = ZONES[zone.type];
  const wob = 0.9 * vnoise(z * 0.07, 0.3, 97);
  const side = zone.seed > 0.5 ? 1 : -1;                                      // which hillside the water comes from / goes to
  const bankX = (zz) => centerX(zz) + side * (corridorHalfAt(zz) + 16);       // up on the bank, among the trees
  if (def.creek) {
    const prev = zoneAt(zone.from - 1), fromLake = prev && ZONES[prev.type].lake;
    let c = funPathX(z), half;
    if (fromLake) { // flowing straight on out of the lake above: full width from the start
      half = CREEK_HALF + 2 * (1 - smoothstep(zone.from, zone.from + 60, z)) + wob;
    } else {        // a trickle off the hillside that curves down into the run and widens
      const k = smoothstep(zone.from, zone.from + 80, z);
      c = bankX(z) + (c - bankX(z)) * k;
      half = 1.1 + (CREEK_HALF * (0.6 + 0.4 * smoothstep(zone.from + 40, zone.from + 120, z)) - 1.1) * smoothstep(zone.from, zone.from + 70, z) + wob * k;
    }
    half += 4 * smoothstep(zone.to - 70, zone.to, z);                         // opening into the lake's mouth
    return { l: c - half, r: c + half };
  }
  if (def.lake) {
    // a rounded oval fed at the top by the creek, draining at the bottom through an outlet stream
    const top = zone.from + 6, bot = zone.to - 34, mid = (top + bot) / 2, hl = (bot - top) / 2;
    const u = (z - mid) / hl;
    const W = Math.min(corridorHalfAt(z) - 6, 46);
    const ov = u * u < 1 ? W * Math.sqrt(1 - u * u) + wob * 1.5 : 0;
    const cxl = centerX(z);
    let l = ov > 0.5 ? cxl - ov : Infinity, r = ov > 0.5 ? cxl + ov : -Infinity;
    const join = (c, h) => { l = Math.min(l, c - h); r = Math.max(r, c + h); };
    const inK = 1 - smoothstep(zone.from + 25, zone.from + 45, z);          // creek mouth joining the oval
    if (inK > 0.01) join(funPathX(z), (CREEK_HALF + 4 + wob) * inK);
    const next = zoneAt(zone.to + 1), toCreek = next && ZONES[next.type].creek;
    if (z > mid + hl * 0.5) {                                                // outlet stream out of the bottom
      const k = toCreek ? 0 : smoothstep(bot - 4, zone.to, z);
      const c = funPathX(z) + (bankX(z) - funPathX(z)) * k;
      join(c, (CREEK_HALF + 1 + wob) * (toCreek ? 1 : 1 - 0.5 * k));
    }
    return r > l ? { l, r } : null;
  }
  return null;
}
// 0/1 (with a 0.4 m soft edge for physics/colour) for being on the ice
export function iceAt(x, z) {
  const e = iceEdges(z);
  if (!e) return 0;
  return smoothstep(e.l - 0.2, e.l + 0.2, x) * (1 - smoothstep(e.r - 0.2, e.r + 0.2, x));
}
// shaping added to the height field by the current zone; `flat` says how much surface noise to remove
function zoneShape(x, z, out) {
  out.dh = 0; out.flat = 0; out.big = 0.6;
  const zone = zoneAt(z);
  if (!zone) return out;
  const def = ZONES[zone.type];
  if (def.ridge) {
    const k = zoneFade(zone, z, 70), ax = Math.abs(x - funPathX(z)), top = ridgeTop(zone);
    out.dh = -RIDGE_DROP * k * smoothstep(top, top + 16, ax); // wide enough for the ground grid to draw it smoothly
    out.flat = k * smoothstep(top + 4, top - 2, ax) * 0.8;   // a clean, rideable spine
  } else if (def.creek) {
    out.flat = 0.35 * smoothstep(CREEK_HALF + 14, CREEK_HALF, Math.abs(x - funPathX(z))) * zoneFade(zone, z, 40);
  } else if (def.lake) {
    const k = zoneFade(zone, z, 60);
    out.flat = k * smoothstep(corridorHalfAt(z) + 10, corridorHalfAt(z) - 4, Math.abs(x - centerX(z)));
    out.big = 1;
  } else if (def.village) {
    // a level street with flat lots for the houses either side (noise eased back in behind them)
    out.flat = zoneFade(zone, z, 60) * smoothstep(40, 26, Math.abs(x - funPathX(z)));
    out.big = 1;
  } else if (def.crevasse) {
    out.dh = rampAt(x, z) - slotDepthAt(x, z);
  }
  return out;
}
const _zs = { dh: 0, flat: 0 };
// What kills you here, if anything (called while grounded)
export function hazardAt(x, z) {
  const zone = zoneAt(z);
  if (!zone) return null;
  const def = ZONES[zone.type];
  if (def.ridge && zoneFade(zone, z, 70) > 0.6 && Math.abs(x - funPathX(z)) > ridgeTop(zone) + 6) return 'Fell off the ridge';
  // Main Street: the storefront rows (village.js) run from zone.from + 62 to zone.to - 48, fronts 10.2 m out
  if (def.village && z > zone.from + 62 && z < zone.to - 48 && Math.abs(x - funPathX(z)) > 10.2 - 0.3) return 'Window shopping';
  return null;
}

// ---------- macro grade profile: steeps (build speed) and flats (test it) ----------
// Cells of WORLD.gradeCell metres; even cells "build" (steep/cruise), odd cells "test" (any,
// flats more likely further down). Grade blends smoothly into the next cell over gradeBlend metres,
// and the drop is integrated analytically so h(z) stays exact.
const gradeCache = new Map();
const prefixCache = new Map();
const lerp = (a, b, t) => a + (b - a) * t;

function gradeOf(cell) {
  if (gradeCache.has(cell)) return gradeCache.get(cell);
  const L = WORLD.gradeCell, zc = cell * L + L / 2;
  const dens = densityAt(zc);
  let g;
  if (dens.fixedGrade != null) g = dens.fixedGrade;
  else {
    const r = hash(cell, 1, 41), r2 = hash(cell, 2, 41);
    const diff = Math.min(1, Math.max(0, (zc - 500) / 4000)); // 0..1 difficulty ramp with distance
    if ((cell & 1) === 0) {
      g = r < 0.55 ? lerp(0.40, 0.50, r2) : lerp(0.26, 0.33, r2);            // build
    } else {
      const pFlat = 0.18 + 0.22 * diff, pGentle = 0.3, pSteep = 0.12;
      if (r < pFlat) g = lerp(0.0, 0.05, r2);                               // flat: stall test
      else if (r < pFlat + pGentle) g = lerp(0.11, 0.17, r2);               // gentle
      else if (r < pFlat + pGentle + pSteep) g = lerp(0.42, 0.52, r2);      // surprise steep
      else g = lerp(0.24, 0.31, r2);                                        // cruise
    }
  }
  gradeCache.set(cell, g);
  return g;
}

function cellDrop(cell) {
  return gradeOf(cell) * WORLD.gradeCell + (gradeOf(cell + 1) - gradeOf(cell)) * WORLD.gradeBlend * 0.5;
}

// cumulative drop from z = 0 to the start of `cell` (cached, walked incrementally)
function prefixDropSafe(cell) {
  if (cell === 0) return 0;
  const hit = prefixCache.get(cell);
  if (hit !== undefined) return hit;
  let acc;
  if (cell > 0) {
    let c = cell - 1;
    while (c > 0 && !prefixCache.has(c)) c--;
    acc = c === 0 ? 0 : prefixCache.get(c);
    for (let k = c; k < cell; k++) { acc += cellDrop(k); prefixCache.set(k + 1, acc); }
  } else {
    let c = cell + 1;
    while (c < 0 && !prefixCache.has(c)) c++;
    acc = c === 0 ? 0 : prefixCache.get(c);
    for (let k = c; k > cell; k--) { acc -= cellDrop(k - 1); prefixCache.set(k - 1, acc); }
  }
  return acc;
}

function dropAt(z) {
  const L = WORLD.gradeCell, T = WORLD.gradeBlend;
  const cell = Math.floor(z / L), x = z - cell * L;
  const g0 = gradeOf(cell);
  let d = g0 * x;
  if (x > L - T) {
    const u = (x - (L - T)) / T, g1 = gradeOf(cell + 1);
    d += (g1 - g0) * T * (u * u * u - (u * u * u * u) / 2);
  }
  return prefixDropSafe(cell) + d;
}

// local grade (for spawn decisions, HUD, etc.)
export function gradeAt(z) {
  const e = 1;
  return (dropAt(z + e) - dropAt(z - e)) / (2 * e);
}

// ---------- ledges: a sharp convex lip, a quick drop, then a long flatter runout ----------
const ledgeCache = new Map();
function ledgeInCell(cell) {
  if (ledgeCache.has(cell)) return ledgeCache.get(cell);
  const L = WORLD.ledgeCell, z0 = cell * L;
  let d = null;
  if (hash(cell, 1, 51) < (densityAt(z0 + L / 2).ledgeChance ?? 0)) {
    const zd = z0 + 10 + hash(cell, 2, 51) * (L - 30);
    const A = 3 + hash(cell, 3, 51) * 4.5, w = 9 + hash(cell, 4, 51) * 7;
    // keep clear of kickers (their ramp + landing)
    let ok = true;
    for (let c = Math.floor((zd - 40) / WORLD.kickerCell); c <= Math.floor((zd + w + 30) / WORLD.kickerCell); c++) {
      const k = kickerInCell(c);
      if (k && k.z + k.len + 30 > zd - 15 && k.z < zd + w + 30) ok = false;
    }
    if (ok) d = { zd, A, w, R: 70 + hash(cell, 5, 51) * 40, wob: hash(cell, 6, 51) * 6.28 };
  }
  ledgeCache.set(cell, d);
  return d;
}

function ledgeHeight(x, z) {
  let h = 0;
  const cell = Math.floor(z / WORLD.ledgeCell);
  for (let c = cell; c >= cell - 2; c--) {
    const d = ledgeInCell(c);
    if (!d) continue;
    const zd = d.zd + 5 * Math.sin(x * 0.045 + d.wob); // wavy lip line across the run
    const u = z - zd;
    if (u < 0 || u > d.w + d.R) continue;
    h -= d.A * smoothstep(0, d.w, u);                  // sharp drop (launches you at speed)
    h += d.A * smoothstep(d.w, d.w + d.R, u);          // runout gives the height back
  }
  return h;
}

// export for world.js (e.g. keep trees off ledge lips)
export function ledgeNear(z) {
  const cell = Math.floor(z / WORLD.ledgeCell);
  for (let c = cell + 1; c >= cell - 1; c--) {
    const d = ledgeInCell(c);
    if (d && z > d.zd - 18 && z < d.zd + d.w + 32) return d; // lip + blind landing zone
  }
  return null;
}

// ---------- per-cell features (cached; cleared on reseed) ----------
const rollerCache = new Map();
const kickerCache = new Map();
let fixedKickers = null;

export function resetTerrainCache() {
  resetZones();
  _fpZ = _chZ = _ieZ = NaN;
  slotCache.clear();
  rollerCache.clear();
  kickerCache.clear();
  kickerRawCache.clear();
  gradeCache.clear();
  prefixCache.clear();
  ledgeCache.clear();
  fixedKickers = null;
}

function rollerInCell(cell) {
  if (rollerCache.has(cell)) return rollerCache.get(cell);
  const L = WORLD.rollerCell, z0 = cell * L;
  let r = null;
  if (hash(cell, 1, 31) < densityAt(z0 + L / 2).rollerChance) {
    r = {
      zc: z0 + 25 + hash(cell, 2, 31) * (L - 50),
      a: 1.4 + hash(cell, 3, 31) * 1.8,
      w: 7 + hash(cell, 4, 31) * 5,
    };
  }
  rollerCache.set(cell, r);
  return r;
}

function rollerHeight(x, z) {
  const r = rollerInCell(Math.floor(z / WORLD.rollerCell));
  if (!r) return 0;
  const d = (z - r.zc) / r.w;
  if (Math.abs(d) > 3) return 0;
  return r.a * Math.exp(-d * d) * (0.7 + 0.3 * vnoise(x * 0.03, r.zc * 0.01, 5));
}

function getFixedKickers() {
  if (!fixedKickers) {
    fixedKickers = [];
    for (const s of SECTIONS) {
      for (const it of s.items || []) {
        if (it.type !== 'kicker') continue;
        const z = s.from + it.at;
        fixedKickers.push({ x: it.dx != null ? centerX(z) + it.dx : funPathX(z + (it.len || 8) / 2), z, len: it.len || 8, h: it.h || 1.6, w: it.w || 6 });
      }
    }
  }
  return fixedKickers;
}

// A kicker: ramp starting at (x, z), rising to height h over len metres, width w, lip at z + len.
// Kickers need room: approach orbs + the arc over it + a landing. If two neighbouring cells'
// kickers would crowd each other, the odd cell's one is dropped (no chains: even cells always win).
export function kickerInCell(cell) {
  if (kickerCache.has(cell)) return kickerCache.get(cell);
  let k = kickerRaw(cell);
  if (k && (cell & 1)) {
    const a = kickerRaw(cell - 1), b = kickerRaw(cell + 1);
    if ((a && k.z - (a.z + a.len) < 62) || (b && b.z - (k.z + k.len) < 62)) k = null;
  }
  kickerCache.set(cell, k);
  return k;
}

const kickerRawCache = new Map();
function kickerRaw(cell) {
  if (kickerRawCache.has(cell)) return kickerRawCache.get(cell);
  const L = WORLD.kickerCell, z0 = cell * L;
  let k = getFixedKickers().find((f) => Math.floor(f.z / L) === cell) || null;
  if (!k && hash(cell, 1, 21) < densityAt(z0 + L / 2).kickerChance) {
    const len = 7 + hash(cell, 2, 21) * 3;
    // you can't steer in the air, so put the kicker where the path runs straight (a swing's apex):
    // try a few spots in the cell and keep the one with the least sideways drift over the flight
    let z = z0 + 12, best = Infinity;
    for (let t = 0; t < 10; t++) {
      const zc = z0 + 12 + ((t + hash(cell, 3, 21)) / 10) * (L - 24 - len);
      const drift = Math.abs(funPathX(zc + len + 25) - funPathX(zc + len / 2));
      if (drift < best) { best = drift; z = zc; }
    }
    k = {
      x: funPathX(z + len / 2), // kickers sit on the fun path
      z, len,
      h: 1.4 + hash(cell, 5, 21) * 0.9,
      w: 5 + hash(cell, 6, 21) * 2.5,
    };
  }
  kickerRawCache.set(cell, k);
  return k;
}

function kickerAt(x, z) {
  const cell = Math.floor(z / WORLD.kickerCell);
  for (let c = cell; c >= cell - 1; c--) {
    const k = kickerInCell(c);
    if (!k) continue;
    const u = z - k.z;
    if (u < 0 || u > k.len || Math.abs(x - k.x) > k.w * 0.5) continue;
    return k;
  }
  return null;
}

export const kickerProfile = (t) => t * t;

// ---------- height field ----------
// Smooth part (grade + noise + rollers + banks). Terrain meshes use this.
export function baseHeight(x, z) {
  const cx = centerX(z);
  const zs = zoneShape(x, z, _zs), keep = 1 - zs.flat;
  let h = -dropAt(z) + zs.dh;
  // big rolling hills + small surface texture (smoothed away on ice and ridge tops)
  h += 5.5 * vnoise(x * 0.0075, z * 0.0075, 1) * (1 - zs.flat * zs.big)
     + (1.4 * vnoise(x * 0.019, z * 0.019, 3) + 0.3 * vnoise(x * 0.04, z * 0.04, 2)) * keep;
  // side-hill: the whole run tilts left/right in places, swinging the fall line
  h += (x - cx) * WORLD.sideTilt * vnoise(z * 0.004, 7.5, 71) * keep;
  h += rollerHeight(x, z) * keep;
  h += ledgeHeight(x, z);
  const d = Math.abs(x - cx) - corridorHalfAt(z);
  if (d > 0) h += (d * d * WORLD.bankSteep) / (1 + d * 0.02);
  return h;
}

// Full ground height including kickers (kickers have their own meshes in world.js).
export function heightAt(x, z) {
  let h = baseHeight(x, z);
  const k = kickerAt(x, z);
  if (k) {
    const hw = k.w * 0.5;
    h += k.h * kickerProfile((z - k.z) / k.len) * smoothstep(hw, hw - 0.6, Math.abs(x - k.x));
  }
  return h;
}

const _g = { x: 0, z: 0 };
// Gradient (dh/dx, dh/dz). Kicker slope is analytic so the lip drop never smears into it.
export function gradientAt(x, z, out = _g) {
  const e = 0.5;
  out.x = (baseHeight(x + e, z) - baseHeight(x - e, z)) / (2 * e);
  out.z = (baseHeight(x, z + e) - baseHeight(x, z - e)) / (2 * e);
  const k = kickerAt(x, z);
  if (k) {
    const hw = k.w * 0.5;
    const t = (z - k.z) / k.len;
    out.z += (2 * k.h * t / k.len) * smoothstep(hw, hw - 0.6, Math.abs(x - k.x));
  }
  return out;
}

// ---------- chunk meshes ----------
// Each chunk row = the rideable run (+-terrainHalfWidth, uniform, height = baseHeight) plus
// low-res FOOTHILLS out to +-FAR_HALF that roll away from the bank tops and vanish into the fog,
// so the run never ends in a visible edge. Foothills carry an instanced snowy forest (no collision).
const FAR_HALF = 520;        // metres from the run centre to the outer edge of the foothills
const ICE_ROWS = 60, ICE_COLS = 10, ICE_MAXV = ICE_ROWS * ICE_COLS * 6, BANK_MAXV = ICE_ROWS * 36;
const FAR_COLS = 14;         // extra columns per side, spaced wider the further out
const FOREST_MAX = 760;      // instance capacity per chunk

function foothill(x, z, e) {
  // e = metres beyond the run's mesh edge: rolling forested hills that then fall away into a misty
  // valley, so the far foothills sit below the horizon and the painted mountains show above them.
  const k1 = smoothstep(0, 120, e), k2 = smoothstep(0, 60, e);
  return 14 * smoothstep(0, 90, e) * (1 - smoothstep(120, 230, e))
    + 22 * vnoise(x * 0.0055, z * 0.0055, 81) * k1
    + 8 * vnoise(x * 0.018, z * 0.018, 82) * k2
    - 160 * smoothstep(110, 340, e);
}

// A simple snowy conifer for the far forest (non-indexed, vertex-coloured): 3 tiers + trunk.
function farTreeGeometry(pal) {
  const snow = new THREE.Color(pal.treeTop), dark = new THREE.Color(pal.treeDark), mid = new THREE.Color(pal.tree);
  const parts = [];
  const add = (g, colorAt) => {
    g = g.toNonIndexed();
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) { colorAt(pos.getY(i), c); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  };
  // cheap: open single-segment cones (7 tris each), no trunk; far away and fogged anyway
  const tiers = [[1.9, 2.8, 0.6], [1.45, 2.4, 2.1], [0.95, 2.1, 3.5]];
  tiers.forEach(([r, h, y0], t) => {
    add(new THREE.ConeGeometry(r, h, 6, 1, true).translate(0, y0 + h / 2, 0), (y, c) => {
      const ty = (y - y0) / h; // 0 base .. 1 tip
      c.copy(t % 2 ? mid : dark).lerp(snow, smoothstep(0.25, 0.7, ty) * 0.9);
    });
  });
  // merge (all non-indexed, same attributes)
  const names = ['position', 'normal', 'color'];
  const total = parts.reduce((n, g) => n + g.attributes.position.count, 0);
  const geo = new THREE.BufferGeometry();
  for (const nm of names) {
    const arr = new Float32Array(total * 3);
    let o = 0;
    for (const g of parts) { arr.set(g.attributes[nm].array, o); o += g.attributes[nm].array.length; }
    geo.setAttribute(nm, new THREE.BufferAttribute(arr, 3));
  }
  geo.computeVertexNormals();
  return geo;
}

export class Terrain {
  constructor(scene, pal) {
    this.scene = scene;
    this.material = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true,
      normalMap: snowNormalMap(), normalScale: new THREE.Vector2(0.9, 0.9),
    });
    addSnowSparkle(this.material);
    this.free = [];
    this.active = new Map();
    this.cSnow = new THREE.Color(pal.snow);
    this.cShade = new THREE.Color(pal.snowShade);
    this.cBank = new THREE.Color(pal.bank);
    this.cForestFloor = new THREE.Color(pal.snowShade).lerp(new THREE.Color(pal.bank), 0.5);
    this.tmp = new THREE.Color();
    this.cIce = new THREE.Color(0xa8d2e6);
    this.cIceDeep = new THREE.Color(0x3f7899);
    this.cVoid = new THREE.Color(0x07101f);
    this.iceMat = new THREE.MeshPhongMaterial({
      map: iceTexture(), vertexColors: true, side: THREE.DoubleSide,
      shininess: 90, specular: 0xd8f0ff, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this.bankMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    // column offsets from the run centre: uniform across the run, then widening into the foothills
    const HW = WORLD.terrainHalfWidth, sx = WORLD.chunkSegX, outer = [];
    for (let i = 1; i <= FAR_COLS; i++) outer.push(HW + (FAR_HALF - HW) * Math.pow(i / FAR_COLS, 1.6));
    this.xoff = [...outer.slice().reverse().map((v) => -v)];
    for (let i = 0; i <= sx; i++) this.xoff.push(((i / sx) * 2 - 1) * HW);
    this.xoff.push(...outer);
    this.treeGeo = farTreeGeometry(pal);
    this.treeMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._c = new THREE.Color();
  }

  update(playerZ) {
    const pc = Math.floor(playerZ / WORLD.chunkLen);
    const lo = pc - WORLD.chunksBehind, hi = pc + WORLD.chunksAhead;
    for (const [i, m] of this.active) {
      if (i < lo || i > hi) { this.scene.remove(m); this.free.push(m); this.active.delete(i); }
    }
    let built = false;
    for (let i = lo; i <= hi; i++) {
      if (this.active.has(i)) continue;
      if (built && this.active.size > 2) break; // spread chunk builds over frames
      const m = this.free.pop() || this.makeMesh();
      this.build(m, i);
      this.scene.add(m);
      this.active.set(i, m);
      built = true;
    }
    return built;
  }

  reset() {
    for (const m of this.active.values()) { this.scene.remove(m); this.free.push(m); }
    this.active.clear();
  }

  makeMesh() {
    const sx = this.xoff.length - 1, sz = WORLD.chunkSegZ, n = (sx + 1) * (sz + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    const idx = [];
    for (let j = 0; j < sz; j++) {
      for (let i = 0; i < sx; i++) {
        const a = j * (sx + 1) + i, b = a + 1, c = a + sx + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.material);
    m.receiveShadow = true;
    const forest = new THREE.InstancedMesh(this.treeGeo, this.treeMat, FOREST_MAX);
    forest.count = 0;
    forest.castShadow = false; forest.receiveShadow = false;
    forest.frustumCulled = false; // spans the whole chunk width; cheap enough to always draw
    m.add(forest);
    m.userData.forest = forest;
    // ice sheet: its own mesh tracing the exact shoreline (rebuilt per chunk), plus the snow bank wall
    const ig = new THREE.BufferGeometry();
    ig.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ICE_MAXV * 3), 3));
    ig.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(ICE_MAXV * 2), 2));
    ig.setAttribute('color', new THREE.BufferAttribute(new Float32Array(ICE_MAXV * 3), 3));
    const ice = new THREE.Mesh(ig, this.iceMat);
    ice.receiveShadow = true;
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(BANK_MAXV * 3), 3));
    bg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(BANK_MAXV * 3), 3));
    const bank = new THREE.Mesh(bg, this.bankMat);
    bank.receiveShadow = true;
    ice.add(bank);
    ice.userData.bank = bank;
    m.add(ice);
    m.userData.ice = ice;
    return m;
  }

  buildIce(mesh, index) {
    const ice = mesh.userData.ice, bank = ice.userData.bank, L = WORLD.chunkLen, ROWS = ICE_ROWS, COLS = ICE_COLS;
    const P = ice.geometry.attributes.position.array, U = ice.geometry.attributes.uv.array, C = ice.geometry.attributes.color.array;
    const BP = bank.geometry.attributes.position.array, BC = bank.geometry.attributes.color.array;
    let v = 0, bv = 0;
    const snowTop = new THREE.Color(0xf2f5fb), snowLow = new THREE.Color(0xb9c6dc);
    const put = (x, y, z) => { P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; U[v * 2] = x / 14; U[v * 2 + 1] = z / 14; C[v * 3] = C[v * 3 + 1] = C[v * 3 + 2] = 1; v++; };
    const bput = (x, y, z, c) => { BP[bv * 3] = x; BP[bv * 3 + 1] = y; BP[bv * 3 + 2] = z; BC[bv * 3] = c.r; BC[bv * 3 + 1] = c.g; BC[bv * 3 + 2] = c.b; bv++; };
    const iceY = (x, z) => baseHeight(x, z) + 0.035;
    const BERM = 0.38, IN = 0.15, TOP = 0.45, OUT = 1.6; // snowbank profile across the shore (m)
    let prev = null;
    for (let j = 0; j <= ROWS; j++) {
      const z = index * L + (j / ROWS) * L, e = iceEdges(z);
      const row = e ? { z, l: e.l, r: e.r } : null;
      if (row && prev && v + COLS * 6 <= ICE_MAXV && bv + 36 <= BANK_MAXV) {
        for (let i = 0; i < COLS; i++) { // strip of quads between the two rows
          const t0 = i / COLS, t1 = (i + 1) / COLS;
          const ax = prev.l + (prev.r - prev.l) * t0, bx = prev.l + (prev.r - prev.l) * t1;
          const cx = row.l + (row.r - row.l) * t0, dx = row.l + (row.r - row.l) * t1;
          put(ax, iceY(ax, prev.z), prev.z); put(cx, iceY(cx, z), z); put(bx, iceY(bx, prev.z), prev.z);
          put(bx, iceY(bx, prev.z), prev.z); put(cx, iceY(cx, z), z); put(dx, iceY(dx, z), z);
        }
        for (const [pa, ca, out] of [[prev.l, row.l, -1], [prev.r, row.r, 1]]) { // snowbank berm along the shore
          // profile: ice edge -> steep inner face -> rounded top -> long outer slope back onto the snow
          const prof = [[-0.05, -0.04, snowLow], [IN, BERM * 0.8, snowTop], [TOP, BERM, snowTop], [OUT, 0.0, snowTop]];
          for (let k = 0; k < prof.length - 1; k++) {
            const [o0, h0, c0] = prof[k], [o1, h1, c1] = prof[k + 1];
            const A = [pa + out * o0, prev.z], B = [pa + out * o1, prev.z], C2 = [ca + out * o0, z], D = [ca + out * o1, z];
            const y = (p, h) => baseHeight(p[0], p[1]) + 0.035 + h;
            bput(A[0], y(A, h0), A[1], c0); bput(B[0], y(B, h1), B[1], c1); bput(C2[0], y(C2, h0), C2[1], c0);
            bput(C2[0], y(C2, h0), C2[1], c0); bput(B[0], y(B, h1), B[1], c1); bput(D[0], y(D, h1), D[1], c1);
          }
        }
      }
      prev = row;
    }
    ice.visible = v > 0;
    ice.geometry.setDrawRange(0, v); bank.geometry.setDrawRange(0, bv);
    if (!v) return;
    for (const g of [ice.geometry, bank.geometry]) {
      for (const k in g.attributes) g.attributes[k].needsUpdate = true;
      g.computeVertexNormals();
      g.computeBoundingSphere();
    }
  }

  heightFar(x, z, c) {
    const HW = WORLD.terrainHalfWidth, dx = x - c, e = Math.abs(dx) - HW;
    if (e <= 0) return baseHeight(x, z);
    // start at the bank top, then settle toward the run's own level so tall gully walls don't
    // turn into a wall of hills that hides the painted mountains
    const seam = baseHeight(c + Math.sign(dx) * HW, z), floor = baseHeight(c, z) + 6;
    return seam + (floor - seam) * smoothstep(0, 230, e) + foothill(x, z, e);
  }

  build(mesh, index) {
    const sx = this.xoff.length - 1, sz = WORLD.chunkSegZ, L = WORLD.chunkLen, HW = WORLD.terrainHalfWidth;
    const geo = mesh.geometry;
    const pos = geo.attributes.position.array, col = geo.attributes.color.array, uv = geo.attributes.uv.array;
    const TILE = 9; // metres per snow-texture tile (world-space, so chunks line up)
    let k = 0, q = 0;
    for (let j = 0; j <= sz; j++) {
      const z = index * L + (j / sz) * L;
      const c = centerX(z), ch = corridorHalfAt(z);
      for (let i = 0; i <= sx; i++) {
        const x = c + this.xoff[i];
        const ax = Math.abs(this.xoff[i]);
        pos[k] = x; pos[k + 1] = this.heightFar(x, z, c); pos[k + 2] = z;
        uv[q++] = x / TILE; uv[q++] = z / TILE;
        const bankT = Math.min(1, Math.max(0, (ax - ch + 4) / 30));
        const n = 0.5 + 0.5 * vnoise(x * 0.06, z * 0.06, 9);
        this.tmp.copy(this.cSnow).lerp(this.cShade, n * 0.55).lerp(this.cBank, bankT * 0.8);
        if (ax <= HW) {
          const sd = slotDepthAt(x, z);
          if (sd > 0.3) this.tmp.lerp(this.cIceDeep, Math.min(1, sd / 4)).lerp(this.cVoid, smoothstep(4, 22, sd));
        }
        if (ax > HW) { // foothills: soft shaded snow under the forest
          const f = 0.5 + 0.5 * vnoise(x * 0.01, z * 0.01, 84);
          this.tmp.lerp(this.cForestFloor, smoothstep(0.35, 0.8, f) * 0.6);
        }
        col[k] = this.tmp.r; col[k + 1] = this.tmp.g; col[k + 2] = this.tmp.b;
        k += 3;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.uv.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    this.buildIce(mesh, index);
    this.buildForest(mesh.userData.forest, index);
  }

  // Snowy forest on the bank tops and foothills, in patches (noise mask), jittered grid.
  buildForest(forest, index) {
    const L = WORLD.chunkLen, z0 = index * L, STEP = 8.5;
    let n = 0;
    for (let z = z0 + STEP * 0.5; z < z0 + L && n < FOREST_MAX; z += STEP) {
      const c = centerX(z), start = Math.max(corridorHalfAt(z) + 45, 105);
      for (let side = -1; side <= 1; side += 2) {
        for (let d = start; d < 330 && n < FOREST_MAX; d += STEP) { // beyond ~330 m it is valley + fog
          const gx = Math.round(d / STEP) * side, gz = Math.round(z / STEP);
          const jx = (hash(gx, gz, 301) - 0.5) * STEP * 0.9, jz = (hash(gx, gz, 302) - 0.5) * STEP * 0.9;
          const x = c + side * d + jx, zz = z + jz;
          const patch = 0.5 + 0.5 * vnoise(x * 0.011, zz * 0.011, 85);
          if (patch < 0.38 || hash(gx, gz, 303) > 0.35 + patch * 0.6) continue;
          const sc = 1.3 + hash(gx, gz, 304) * 1.6 + smoothstep(150, 450, d) * 1.2;
          this._e.set((hash(gx, gz, 305) - 0.5) * 0.1, hash(gx, gz, 306) * 6.28, 0);
          this._m.compose(this._p.set(x, this.heightFar(x, zz, centerX(zz)) - 0.3, zz),
            this._q.setFromEuler(this._e), this._s.set(sc, sc * (0.85 + hash(gx, gz, 307) * 0.4), sc));
          forest.setMatrixAt(n, this._m);
          const b = 0.85 + hash(gx, gz, 308) * 0.25;
          forest.setColorAt(n, this._c.setRGB(b, b, b));
          n++;
        }
      }
    }
    forest.count = n;
    forest.instanceMatrix.needsUpdate = true;
    if (forest.instanceColor) forest.instanceColor.needsUpdate = true;
  }
}
