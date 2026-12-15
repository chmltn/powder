// config.js: every tunable number and the data-driven world description.
// Everything here is live-editable from the console via window.game.TUNING / .WORLD / .SECTIONS.

export const TUNING = {
  // ground motion (m, s)
  startSpeed: 9,
  slopeGravity: 14,     // how hard the grade pulls you downhill
  friction: 0.6,        // constant snow friction (m/s^2)
  drag: 0.006,          // air drag (times v^2)
  maxSpeed: 25,         // soft top speed when riding normally (m/s)
  tuckMaxSpeed: 32,     // soft top speed while tucking
  tuckAccel: 3.5,
  tuckDragMul: 0.55,
  brakeDecel: 13,

  // steering
  turnRate: 1.9,        // max yaw rate (rad/s)
  turnResponse: 7,      // how quickly yaw rate follows input
  turnBleed: 0.06,      // speed lost per (rad/s of yaw) per second, as a fraction
  fallLinePull: 0.8,    // how strongly the slope swings you back down the fall line
  maxHeading: 1.35,     // max angle from straight downhill (rad)

  // ice (creek + lake): fraction of normal snow friction / turning grip
  iceFriction: 0.05,
  iceGrip: 0.68,        // turning on ice is a bit slidey, still controllable
  iceGlide: 1.6,        // m/s^2 of free speed while on ice

  // stalling: grounded below stallSpeed for stallTime seconds = game over
  stallSpeed: 3,
  stallTime: 1.5,

  // air
  gravity: 18,
  groundStick: 4,       // extra pull while grounded; higher = harder to catch air off crests
  coyoteTime: 0.12,     // grace period after leaving the ground where you can still jump/steer
  jumpMin: 4.5,         // tap jump vertical speed
  jumpMax: 10,          // fully charged jump vertical speed
  chargeTime: 0.7,      // seconds to full charge
  lipPop: 0.65,         // fraction of the charged jump added when you leave a lip while charging
  flipRate: 7.5,        // rad/s while holding Space in the air
  spinRate: 7.5,        // rad/s while holding A/D in the air
  flipTolerance: 0.75,  // rad off upright allowed on landing
  spinTolerance: 0.7,   // rad off a multiple of 180 degrees allowed on landing
  minTrickAir: 0.35,    // seconds of air before a landing is scored

  // trick rewards
  landBoost: 3,               // instant m/s added on a clean trick landing (scaled by trick count)
  trickRaisesTopSpeed: true,  // toggle the temporary top-speed bonus
  trickTopSpeedBonus: 6,      // m/s added to top speed after a clean trick
  trickTopSpeedSecs: 3,
  flipPoints: 250,
  spin180Points: 100,
  bigAirTime: 1.3,
  forgiveAir: 0.55,      // landings after less air than this never crash (surprise hops mid-turn)
  airTrickTime: 0.7,     // plain air at least this long counts as a trick (points + speed)
  orbPoints: 20,
  grabMinTime: 0.2,           // seconds a grab must be held to count
  grabPoints: 120,            // base points for a grab
  grabPointsPerSec: 180,      // extra points per second held
  grabBoost: 0.6,             // fraction of landBoost for a grab with no rotation

  // collisions
  riderRadius: 0.4,
  orbRadius: 1.9,

  // camera
  camDistance: 8.5,
  camHeight: 5.0,
  camLookAhead: 12,
  camFov: 62,
  camSpeedPull: 5,      // extra metres back at top speed
  camSpeedRise: 1.6,    // extra metres up at top speed
  camShake: 0,          // metres of rumble at top speed (0 = off; it read as wobble)
  fovKick: 14,
};

export const WORLD = {
  seed: 1337,           // replaced with a random seed each run unless ?seed=N is in the URL
  grade: 0.27,          // downhill drop per metre of forward travel
  corridorHalf: 38,     // average half-width of the rideable floor before the banks rise
  corridorVary: 34,     // +/- variation: narrow gullies to wide bowls
  corridorMin: 15,
  gradeCell: 120,       // macro grade cells: even = build speed (steep), odd = test (flats etc.)
  gradeBlend: 45,       // metres to blend between cell grades
  ledgeCell: 110,       // at most one ledge (drop-off) per this many metres
  sideTilt: 0.12,       // how much the run can tilt sideways (swings the fall line)
  bankSteep: 0.02,
  terrainHalfWidth: 115,
  chunkLen: 60,
  chunkSegX: 70,        // ~3.3 m columns so the ridge edges read
  chunkSegZ: 32,        // ~1.9 m rows so crevasse slots read in the mesh
  chunksAhead: 6,       // 360 m: lighter fog needs the world built further out to hide its end
  chunksBehind: 1,
  kickerCell: 75,       // at most one kicker per this many metres
  rollerCell: 90,       // at most one roller (crest) per this many metres
  arcSpeed: 20,         // speed assumed when laying orb arcs over kickers
};

// Biomes: palette + density. Add more and point SECTIONS at them.
export const BIOMES = {
  dusk: {
    name: 'Dusk Teal',
    palette: {
      skyTop: 0x3a4570, skyMid: 0x8e98bd, horizon: 0xd3cdd8, skyBottom: 0xd3cdd8,
      fog: 0xd3cdd8, fogDensity: 0.0055, // snowy haze: half-faded at ~150 m, ~97% by the end of the built world
      sun: 0xffc9a8, sunIntensity: 2.5, sunDir: [0.55, 0.24, 0.8],
      hemiSky: 0xb4d4e0, hemiGround: 0x4a5582, hemiIntensity: 1.9,
      snow: 0xe6eff3, snowShade: 0xa6cdd6, bank: 0xb7bfe3,
      trunk: 0x5b3f4f, treeDark: 0x1d4f5e, tree: 0x2a6b78, treeTop: 0xcfe6ea,
      rock: 0x585b7e,
      kicker: 0xf3f7f9, kickerLip: 0xff7a63,
      orb: 0xffd890, orbGlow: 0xff9a6a,
      // rider: red / black
      jacket: 0xc8202b, pants: 0x18181d, scarf: 0x1c1c22, beanie: 0x18181d,
      skin: 0xf0c6a6, board: 0x141418, boardStripe: 0xe0262f, goggles: 0x101014,
      spray: 0xf4fbff,
    },
    density: {
      edgeTrees: 26,    // trees per chunk along the corridor edges and banks
      floorTrees: 5,    // trees per chunk out on the open floor
      rocks: 6,         // rocks per chunk on the floor
      orbLines: 1.4,    // orb lines per chunk
      kickerChance: 0.6,
      rollerChance: 0.55,
      ledgeChance: 0.35,
    },
  },
};

// Sections: ordered stretches of the run (by forward distance z, metres).
// `density` overrides the biome's density; `items` are hand-placed things
// (z = section.from + at, x = corridor centre + dx). Supported item types:
// kicker {len,h,w}, rock {size}, tree {size}, orbLine {n, amp}.
// This is the hook for scripted "teaching" segments.
export const SECTIONS = [
  {
    name: 'warmup', from: -1000, to: 200, biome: 'dusk',
    density: { floorTrees: 0, rocks: 0, kickerChance: 0, rollerChance: 0, ledgeChance: 0, orbLines: 2, fixedGrade: 0.3 },
  },
  {
    name: 'first-kicker', from: 200, to: 360, biome: 'dusk',
    density: { floorTrees: 0, rocks: 0, kickerChance: 0, rollerChance: 0, ledgeChance: 0, orbLines: 0.5, fixedGrade: 0.3 },
    items: [
      { type: 'kicker', at: 60, len: 8, h: 1.7, w: 6.5 },             // no dx: sits on the fun path
      { type: 'rock', at: 130, offPath: 9, size: 1.3 },                // beside the path, to steer around
    ],
  },
  { name: 'open-run', from: 360, to: Infinity, biome: 'dusk' },
];

export function sectionAt(z) {
  for (const s of SECTIONS) if (z >= s.from && z < s.to) return s;
  return SECTIONS[SECTIONS.length - 1];
}

// ---------- zones: after the hand-made opening, the run is a random sequence of zones ----------
// Each zone type changes what spawns. `density` overrides the biome; flags drive world.js layouts.
export const ZONES = {
  // path*: shape of the single orb "fun path" in this zone (wavelength m, amplitude as a fraction of
  // corridor half-width, 2nd-harmonic mix, max amplitude m). Followable: lateral slope is capped.
  open:   { name: 'Open Powder',  len: [280, 450], weight: 1.0, density: {}, pathWl: 190, pathAmp: 0.32, pathHarm: 0.22 },
  slalom: { name: 'Boulder Gates', len: [300, 450], weight: 1.0, slalom: true, pathWl: 0, pathAmp: 0.3, pathHarm: 0, pathMaxA: 8.5,
            density: { floorTrees: 0, rocks: 0, orbLines: 0, ledgeChance: 0, kickerChance: 0 } },
  forest: { name: 'Pine Cut',      len: [380, 560], weight: 1.0, forestPath: true, pathWl: 175, pathAmp: 0.34, pathHarm: 0.15,
            density: { edgeTrees: 0, floorTrees: 0, rocks: 0, orbLines: 0, ledgeChance: 0, kickerChance: 0, rollerChance: 0.25 } },
  park:   { name: 'Kicker Park',   len: [260, 380], weight: 0.7, pathWl: 210, pathAmp: 0.28, pathHarm: 0.2,
            density: { kickerChance: 1.0, rocks: 2, floorTrees: 1, ledgeChance: 0.6, orbLines: 2 } },
  // a narrow spine with drop-offs on both sides: stay on top
  ridge:  { name: 'Knife Ridge',   len: [260, 380], weight: 0.9, ridge: true, pathWl: 260, pathAmp: 0.12, pathHarm: 0.1, pathMaxA: 5,
            grow: { amp: 0.33, maxA: 11, wl: -90, slope: 0.24 },   // at full difficulty: curvy (still followable)
            density: { edgeTrees: 10, floorTrees: 0, rocks: 0, kickerChance: 0, ledgeChance: 0, rollerChance: 0, fixedGrade: 0.27 } },
  // deep gaps across the run, each with a launch ramp: carry speed and you fly them; too slow and you drop in
  crevasse: { name: 'Crevasse Field', len: [320, 440], weight: 0.8, crevasse: true, pathWl: 220, pathAmp: 0.22, pathHarm: 0.12,
            density: { floorTrees: 0, rocks: 1, kickerChance: 0, ledgeChance: 0, rollerChance: 0, fixedGrade: 0.14 } },
  // an icy channel that always runs out onto a frozen lake
  creek:  { name: 'Frozen Creek',  len: [240, 340], weight: 0.8, creek: true, then: 'lake', pathWl: 170, pathAmp: 0.3, pathHarm: 0.15,
            density: { floorTrees: 2, rocks: 0, kickerChance: 0, ledgeChance: 0, rollerChance: 0, fixedGrade: 0.2 } },
  lake:   { name: 'Frozen Lake',   len: [150, 190], weight: 0, lake: true, pathWl: 260, pathAmp: 0.22, pathHarm: 0.1,
            density: { edgeTrees: 16, floorTrees: 0, rocks: 0, kickerChance: 0, ledgeChance: 0, rollerChance: 0, fixedGrade: 0 } }, // level: lakes are flat
  // a street of chalets with Christmas lights and villagers cheering you through
  village: { name: 'Snowfall Village', len: [260, 360], weight: 0.8, village: true, pathWl: 240, pathAmp: 0.05, pathHarm: 0.1, pathMaxA: 2.5,
            density: { edgeTrees: 8, floorTrees: 0, rocks: 0, kickerChance: 0, ledgeChance: 0, rollerChance: 0, fixedGrade: 0.18 } },
  // sparse tall trees: lots of lines through
  glades: { name: 'Glades',        len: [300, 440], weight: 1.0, pathWl: 160, pathAmp: 0.32, pathHarm: 0.25,
            density: { floorTrees: 16, rocks: 0, edgeTrees: 20, kickerChance: 0.25, ledgeChance: 0.2 } },
};
export const ZONE_START = 360; // where the procedural zones begin (end of the opening sections)
export const OPENING_PATH = { wl: 190, amp: 0.26, harm: 0.2 };
let zoneList = [];
function zhash(a, b) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(WORLD.seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// section tester (see debug.js): when set, every zone is this type
export const DEBUG = { zone: null, prog: null }; // prog: difficulty override 0..1

let _zZ = NaN, _zV = null;
export function resetZones() { zoneList = []; _zZ = NaN; }
export function zoneAt(z) {
  if (z === _zZ) return _zV;
  _zV = zoneAtRaw(z); _zZ = z;
  return _zV;
}
function zoneAtRaw(z) {
  if (z < ZONE_START) return null;
  while (!zoneList.length || zoneList[zoneList.length - 1].to <= z) {
    const i = zoneList.length, prev = zoneList[i - 1];
    let type = 'open';
    if (DEBUG.zone) type = i > 0 && prev.type === DEBUG.zone && ZONES[prev.type].then ? ZONES[prev.type].then : DEBUG.zone;
    else if (i > 0 && ZONES[prev.type].then) type = ZONES[prev.type].then; // e.g. creek -> lake
    else if (i > 0) { // weighted pick, never the same type twice in a row
      const opts = Object.keys(ZONES).filter((k) => k !== prev.type && ZONES[k].weight > 0);
      let tot = 0; for (const k of opts) tot += ZONES[k].weight;
      let u = zhash(i, 1) * tot;
      for (const k of opts) { u -= ZONES[k].weight; if (u <= 0) { type = k; break; } }
    }
    const def = ZONES[type], [a, b] = def.len, from = prev ? prev.to : ZONE_START;
    // difficulty 0..1 grows over the first 4 km (debug can pin it)
    const prog = DEBUG.prog ?? Math.min(1, (from - ZONE_START) / 4000);
    const gr = def.grow || {};
    const wl = def.slalom ? 2 * (62 - 10 * prog) : def.pathWl + (gr.wl || 0) * prog; // slalom: one gate per half wave
    const phase0 = prev ? prev.phase0 + ((prev.to - prev.from) * 2 * Math.PI) / prev.wl : zhash(0, 9) * 2 * Math.PI;
    const shape = { amp: def.pathAmp + (gr.amp || 0) * prog, harm: def.pathHarm, maxA: def.pathMaxA != null ? def.pathMaxA + (gr.maxA || 0) * prog : undefined,
                    wl, slope: 0.3 + (gr.slope || 0) * prog };
    const prevShape = prev ? prev.shape : OPENING_PATH;
    zoneList.push({ type, index: i, from, to: from + a + zhash(i, 2) * (b - a), seed: zhash(i, 3), wl, phase0, prog, prevShape, shape });
  }
  // binary search
  let lo = 0, hi = zoneList.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (zoneList[m].to <= z) lo = m + 1; else hi = m; }
  return zoneList[lo];
}

export function densityAt(z) {
  const s = sectionAt(z);
  const zone = s.to === Infinity ? zoneAt(z) : null;
  return { ...BIOMES[s.biome].density, ...(s.density || {}), ...(zone ? ZONES[zone.type].density : {}) };
}
