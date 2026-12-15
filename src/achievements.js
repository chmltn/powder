// achievements.js: achievement definitions, per-run + lifetime stat tracking, personal bests and
// persistence. DOM-free (the HUD renders it), so it can be tested under node.
import { TUNING, WORLD, ZONES, zoneAt } from './config.js';

const KEY = 'powder.progress.v1';
const MAX_RUNS = 15;
export const TIERS = {
  bronze: { name: 'Bronze', color: '#e0a477' },
  silver: { name: 'Silver', color: '#d3dcef' },
  gold:   { name: 'Gold',   color: '#ffd36b' },
  summit: { name: 'Summit', color: '#d6b8ff' },
};
const ZONE_ICON = '❄';

// stat: 'best.x' (best-ever single-run value, updated live) or 'life.x' (lifetime total).
// goal: unlocks when stat >= goal. fmt: how to print progress (optional).
export const ACHIEVEMENTS = [
  // distance in one run
  { id: 'dist500',  name: 'First Tracks',        desc: 'Ride 500 m in one run',             tier: 'bronze', icon: '▲', stat: 'best.distance', goal: 500, fmt: 'm' },
  { id: 'dist1k',   name: 'The Long Way Down',   desc: 'Ride 1 km in one run',              tier: 'silver', icon: '▲', stat: 'best.distance', goal: 1000, fmt: 'm' },
  { id: 'dist2500', name: 'Deep Descent',        desc: 'Ride 2.5 km in one run',            tier: 'gold',   icon: '▲', stat: 'best.distance', goal: 2500, fmt: 'm' },
  { id: 'dist5k',   name: 'Valley Floor',        desc: 'Ride 5 km in one run',              tier: 'summit', icon: '▲', stat: 'best.distance', goal: 5000, fmt: 'm' },
  // lifetime distance
  { id: 'life10k',  name: 'Frequent Descender',  desc: 'Ride 10 km in total',               tier: 'silver', icon: '⛰', stat: 'life.distance', goal: 10000, fmt: 'km' },
  { id: 'life42k',  name: 'Snow Marathon',       desc: 'Ride 42.2 km in total',             tier: 'gold',   icon: '⛰', stat: 'life.distance', goal: 42195, fmt: 'km' },
  // tricks
  { id: 'flip1',    name: 'Head Over Heels',     desc: 'Land a backflip',                   tier: 'bronze', icon: '↻', stat: 'life.flips', goal: 1 },
  { id: 'flip2',    name: 'Double Rainbow',      desc: 'Land a double backflip',            tier: 'gold',   icon: '↻', stat: 'best.maxFlips', goal: 2 },
  { id: 'spin540',  name: 'Five-Forty',          desc: 'Land a 540 spin',                   tier: 'silver', icon: '⟳', stat: 'best.maxHalves', goal: 3 },
  { id: 'cork',     name: 'Corkscrew',           desc: 'Flip and spin in the same trick',   tier: 'silver', icon: '✺', stat: 'life.flipSpins', goal: 1 },
  { id: 'combo3',   name: 'Chain Reaction',      desc: 'Chain a ×3 trick combo',            tier: 'silver', icon: '⛓', stat: 'best.combo', goal: 3 },
  { id: 'combo5',   name: 'Unbroken',            desc: 'Chain a ×5 trick combo',            tier: 'gold',   icon: '⛓', stat: 'best.combo', goal: 5 },
  { id: 'grab1',    name: 'Hands On',            desc: 'Land a grab',                       tier: 'bronze', icon: '✋', stat: 'life.grabs', goal: 1 },
  { id: 'grabflip', name: 'Grab Bag',            desc: 'Grab and flip in the same trick',   tier: 'gold',   icon: '✋', stat: 'life.grabFlips', goal: 1 },
  { id: 'air2',     name: 'Hang Time',           desc: 'Stay airborne for 2 seconds',       tier: 'silver', icon: '☁', stat: 'best.longestAir', goal: 2, fmt: 's' },
  // speed
  { id: 'speed90',  name: 'Wind Burn',           desc: 'Hit 90 km/h',                       tier: 'bronze', icon: '➹', stat: 'best.topSpeed', goal: 90, fmt: 'kmh' },
  { id: 'speed110', name: 'Terminal Velocity',   desc: 'Hit 110 km/h',                      tier: 'silver', icon: '➹', stat: 'best.topSpeed', goal: 110, fmt: 'kmh' },
  { id: 'boost125', name: 'Afterburner',         desc: 'Hit 125 km/h while trick-boosted',  tier: 'gold',   icon: '🔥', stat: 'best.boostSpeed', goal: 125, fmt: 'kmh' },
  // orbs
  { id: 'orbs100',  name: 'Glow Getter',         desc: 'Collect 100 orbs in one run',       tier: 'silver', icon: '✦', stat: 'best.orbsRun', goal: 100 },
  { id: 'orbs1k',   name: 'Firefly Jar',         desc: 'Collect 1,000 orbs in total',       tier: 'gold',   icon: '✦', stat: 'life.orbs', goal: 1000 },
  { id: 'streak40', name: 'Connect the Dots',    desc: 'Collect 40 orbs in a row without missing one', tier: 'gold', icon: '✦', stat: 'best.streak', goal: 40 },
  // zones
  { id: 'z_forest', name: 'Through the Pines',   desc: 'Make it out of a Pine Cut',         tier: 'bronze', icon: ZONE_ICON, stat: 'life.zone_forest', goal: 1 },
  { id: 'z_slalom', name: 'Gatekeeper',          desc: 'Make it through the Boulder Gates', tier: 'bronze', icon: ZONE_ICON, stat: 'life.zone_slalom', goal: 1 },
  { id: 'z_park',   name: 'Park Rat',            desc: 'Make it out of a Kicker Park',      tier: 'bronze', icon: ZONE_ICON, stat: 'life.zone_park', goal: 1 },
  { id: 'z_open',   name: 'Open Season',         desc: 'Cross a stretch of Open Powder',    tier: 'bronze', icon: ZONE_ICON, stat: 'life.zone_open', goal: 1 },
  { id: 'tour',     name: 'Grand Tour',          desc: 'Clear all four kinds of zone in one run', tier: 'gold', icon: ZONE_ICON, stat: 'best.zoneTypesRun', goal: 4 },
  // near misses
  { id: 'near1',    name: 'Close Shave',         desc: 'Pass within a metre of a tree or rock', tier: 'bronze', icon: '✧', stat: 'life.nearMisses', goal: 1 },
  { id: 'near10',   name: 'Needle Threader',     desc: '10 near misses in one run',         tier: 'silver', icon: '✧', stat: 'best.nearRun', goal: 10 },
  // for fun
  { id: 'quick',    name: 'Gravity Check',       desc: 'Wipe out in the first 5 seconds',   tier: 'bronze', icon: '☺', stat: 'life.quickCrashes', goal: 1, funny: true },
  { id: 'stall',    name: 'Out of Steam',        desc: 'Coast to a complete stop',          tier: 'bronze', icon: '☺', stat: 'life.stalls', goal: 1, funny: true },
  { id: 'petrock',  name: 'Pet Rock',            desc: 'Crash into the very first rock',    tier: 'bronze', icon: '☺', stat: 'life.petRock', goal: 1, funny: true },
  { id: 'hugger',   name: 'Tree Hugger',         desc: 'Hug 10 trees (lifetime)',           tier: 'silver', icon: '☺', stat: 'life.treeHugs', goal: 10, funny: true },
];
export const ACH_BY_ID = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.id, a]));

const BEST_KEYS = ['distance', 'score', 'topSpeed', 'boostSpeed', 'longestAir', 'combo', 'orbsRun', 'nearRun',
  'streak', 'zonesRun', 'zoneTypesRun', 'maxFlips', 'maxHalves', 'trickPoints'];
const LIFE_KEYS = ['runs', 'distance', 'tricks', 'orbs', 'flips', 'grabs', 'grabFlips', 'flipSpins', 'nearMisses',
  'crashes', 'stalls', 'treeHugs', 'quickCrashes', 'petRock', 'zones', 'time',
  ...Object.keys(ZONES).map((k) => 'zone_' + k)];

function freshData() {
  const life = {}, best = {};
  for (const k of LIFE_KEYS) life[k] = 0;
  for (const k of BEST_KEYS) best[k] = 0;
  best.trick = null; // { text, points }
  return { v: 1, unlocked: {}, life, best, runs: [] };
}

function freshRun(seed) {
  return {
    seed, time: 0, distance: 0, score: 0, orbs: 0, orbsSeen: 0, streak: 0, streakBest: 0,
    topSpeed: 0, boostSpeed: 0, longestAir: 0, combo: 0, trick: null, tricks: 0,
    nearMisses: 0, zones: [], unlocked: [], startZ: null, lastZ: null, zoneIndex: null, done: false,
  };
}

const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);

export class Achievements {
  constructor() {
    this.data = this.load();
    this.onUnlock = null; // (def) => void
    this.run = freshRun(0);
    this.run.done = true;
    this.prevBest = { ...this.data.best };
  }

  load() {
    const d = freshData();
    try {
      const raw = store()?.getItem(KEY);
      if (raw) {
        const p = JSON.parse(raw);
        Object.assign(d.unlocked, p.unlocked || {});
        Object.assign(d.life, p.life || {});
        Object.assign(d.best, p.best || {});
        d.runs = Array.isArray(p.runs) ? p.runs.slice(-MAX_RUNS) : [];
      }
      const legacy = Number(store()?.getItem('powder.best') || 0);
      if (legacy > d.best.score) d.best.score = legacy;
    } catch { /* corrupted save: start fresh */ }
    return d;
  }

  save() {
    try { store()?.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage full / blocked */ }
  }

  reset() { this.data = freshData(); this.save(); }

  value(stat) {
    const [scope, key] = stat.split('.');
    return this.data[scope][key] || 0;
  }

  progress(def) { return Math.min(1, this.value(def.stat) / def.goal); }

  check() {
    for (const def of ACHIEVEMENTS) {
      if (this.data.unlocked[def.id]) continue;
      if (this.value(def.stat) >= def.goal) {
        this.data.unlocked[def.id] = Date.now();
        this.run.unlocked.push(def.id);
        this.dirty = true;
        if (this.onUnlock) this.onUnlock(def);
      }
    }
  }

  bump(key, v) { // live best-of update
    if (v > (this.data.best[key] || 0)) this.data.best[key] = v;
  }

  // ---------------- run lifecycle ----------------
  startRun(seed) {
    if (!this.run.done && this.run.distance > 20) this.finish({}); // R mid-run still counts
    this.run = freshRun(seed);
    this.prevBest = { ...this.data.best, trick: this.data.best.trick };
  }

  // Per frame. riding = actually descending (not title, not crashed).
  update(dt, s, world, riding, score) {
    const r = this.run;
    if (r.done || !riding) return;
    if (r.startZ === null) { r.startZ = s.startZ ?? s.z; r.lastZ = s.z; }
    r.time += dt;
    this.data.life.time += dt;
    r.score = score;
    this.bump('score', score);
    const d = Math.max(0, s.z - r.startZ);
    if (s.z > r.lastZ) { this.data.life.distance += s.z - r.lastZ; r.lastZ = s.z; }
    r.distance = d;
    this.bump('distance', Math.floor(d));
    const kmh = s.speed * 3.6;
    if (kmh > r.topSpeed) { r.topSpeed = kmh; this.bump('topSpeed', Math.round(kmh)); }
    if (s.boostTime > 0 && kmh > r.boostSpeed) { r.boostSpeed = kmh; this.bump('boostSpeed', Math.round(kmh)); }

    // zones: leaving a zone alive = cleared
    const zone = zoneAt(s.z);
    const zi = zone ? zone.index : null;
    if (zi !== r.zoneIndex) {
      if (r.zoneIndex !== null && r.zoneType) {
        r.zones.push(r.zoneType);
        this.data.life.zones++;
        this.data.life['zone_' + r.zoneType] = (this.data.life['zone_' + r.zoneType] || 0) + 1;
        this.bump('zonesRun', r.zones.length);
        this.bump('zoneTypesRun', new Set(r.zones).size);
      }
      r.zoneIndex = zi;
      r.zoneType = zone ? zone.type : null;
    }

    if (world) this.scanWorld(s, world);
    this.check();
    this.saveTimer = (this.saveTimer || 0) + dt;
    if (this.dirty && this.saveTimer > 2) { this.save(); this.dirty = false; this.saveTimer = 0; }
  }

  // near misses + orbs that slipped past (breaks the streak). Only looks at the rider's chunks.
  scanWorld(s, world) {
    const r = this.run, L = WORLD.chunkLen, pc = Math.floor(s.z / L), rr = TUNING.riderRadius;
    for (let i = pc - 1; i <= pc + 1; i++) {
      const ch = world.chunks.get(i);
      if (!ch) continue;
      for (const o of ch.obstacles) {
        const dz = o.z - s.z;
        if (dz > 2.5 || o._nmDone) continue;
        if (dz > -1.5) {
          if (s.y < o.top + 0.3) {
            const d = Math.hypot(o.x - s.x, dz) - o.r - rr;
            if (d < (o._nm ?? Infinity)) o._nm = d;
          }
        } else {
          o._nmDone = true;
          if (o._nm !== undefined && o._nm > 0 && o._nm < 1.0) {
            r.nearMisses++;
            this.data.life.nearMisses++;
            this.bump('nearRun', r.nearMisses);
          }
        }
      }
      for (const o of ch.orbs) {
        if (o._seen || o.z > s.z - 2) continue;
        o._seen = true;
        r.orbsSeen++;
        if (!o.taken) r.streak = 0;
      }
    }
  }

  onOrb() {
    const r = this.run;
    if (r.done) return;
    r.orbs++;
    r.streak++;
    r.streakBest = Math.max(r.streakBest, r.streak);
    this.data.life.orbs++;
    this.bump('orbsRun', r.orbs);
    this.bump('streak', r.streakBest);
    this.check();
  }

  onTrick(e, points, combo = 1) {
    const r = this.run, L = this.data.life;
    if (r.done) return;
    const flips = e.flips || 0, halves = e.halves || 0, grab = /grab/i.test(e.text || '');
    r.tricks++; L.tricks++;
    L.flips += flips;
    if (grab) L.grabs++;
    if (grab && flips) L.grabFlips++;
    if (flips && halves) L.flipSpins++;
    r.combo = Math.max(r.combo, combo);
    this.bump('combo', combo);
    this.bump('maxFlips', flips);
    this.bump('maxHalves', halves);
    if (!r.trick || points > r.trick.points) r.trick = { text: e.text, points };
    if (points > (this.data.best.trickPoints || 0)) { this.data.best.trickPoints = points; this.data.best.trick = { text: e.text, points }; }
    this.check();
  }

  onLand(e) {
    const r = this.run;
    if (r.done || !e) return;
    const air = e.air || 0;
    if (air > r.longestAir) { r.longestAir = air; this.bump('longestAir', Math.round(air * 100) / 100); }
    this.check();
  }

  // Crash / stall ends the run. reason: the crash text; kind: 'stall' | 'fall'.
  onCrash(reason = '', kind = 'fall', s = null) {
    const r = this.run, L = this.data.life;
    if (r.done) return null;
    L.crashes++;
    if (kind === 'stall') L.stalls++;
    else {
      if (r.time < 5) L.quickCrashes++;
      if (/tree/i.test(reason)) L.treeHugs++;
      if (/rock/i.test(reason) && s && s.z < 360) L.petRock++; // the hand-placed teaching rock
    }
    this.check();
    return this.finish({ reason, kind });
  }

  // Close the run: lifetime counters, run log, new-best flags, "almost there". Returns a summary.
  finish({ reason = '', kind = '' } = {}) {
    const r = this.run, D = this.data, P = this.prevBest;
    r.done = true;
    D.life.runs++;
    const row = {
      date: Date.now(), seed: r.seed, distance: Math.floor(r.distance), score: r.score,
      topSpeed: Math.round(r.topSpeed), air: Math.round(r.longestAir * 10) / 10, combo: r.combo,
      orbs: r.orbs, near: r.nearMisses, zones: r.zones.length, trick: r.trick, reason, kind,
    };
    D.runs.push(row);
    if (D.runs.length > MAX_RUNS) D.runs.splice(0, D.runs.length - MAX_RUNS);
    this.check();
    this.save();
    this.dirty = false;
    const first = D.life.runs <= 1;
    const nb = (cur, prev) => !first && cur > 0 && cur > (prev || 0);
    const newBest = {
      distance: nb(row.distance, P.distance), score: nb(row.score, P.score),
      topSpeed: nb(row.topSpeed, P.topSpeed), air: nb(r.longestAir, P.longestAir),
      trick: nb(r.trick?.points || 0, P.trickPoints), combo: nb(r.combo, P.combo),
      orbs: nb(r.orbs, P.orbsRun), near: nb(r.nearMisses, P.nearRun), zones: nb(r.zones.length, P.zonesRun),
    };
    return {
      run: { ...row, orbsTotal: Math.max(r.orbsSeen, r.orbs), longestAir: r.longestAir, zoneNames: r.zones.map((z) => ZONES[z]?.name || z) },
      newBest,
      unlocked: r.unlocked.map((id) => ACH_BY_ID[id]),
      almost: this.almost(3),
    };
  }

  // locked achievements closest to done (funny ones excluded: they're surprises)
  almost(n = 3) {
    return ACHIEVEMENTS.filter((a) => !this.data.unlocked[a.id] && !a.funny)
      .map((a) => ({ def: a, p: this.progress(a), value: this.value(a.stat) }))
      .filter((x) => x.p < 1)
      .sort((a, b) => b.p - a.p)
      .slice(0, n);
  }

  // everything the Mountain Log needs
  snapshot() {
    const D = this.data;
    return {
      life: { ...D.life }, best: { ...D.best }, runs: D.runs.slice(),
      list: ACHIEVEMENTS.map((a) => ({ def: a, unlocked: !!D.unlocked[a.id], at: D.unlocked[a.id] || 0, p: this.progress(a), value: this.value(a.stat) })),
      count: ACHIEVEMENTS.filter((a) => D.unlocked[a.id]).length, total: ACHIEVEMENTS.length,
    };
  }
}

// "1,240 m", "3.4 km", "2.1 s", "112 km/h"
export function fmtValue(v, fmt) {
  if (fmt === 'm') return `${Math.floor(v).toLocaleString()} m`;
  if (fmt === 'km') return `${(v / 1000).toFixed(v >= 10000 ? 0 : 1)} km`;
  if (fmt === 's') return `${(+v).toFixed(1)} s`;
  if (fmt === 'kmh') return `${Math.round(v)} km/h`;
  return Math.floor(v).toLocaleString();
}
