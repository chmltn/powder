// main.js: renderer, game state machine (title / riding / crashed), main loop, restart.
import * as THREE from 'three';
import { TUNING, WORLD, BIOMES, SECTIONS, sectionAt, DEBUG, ZONE_START } from './config.js';
import { ZoneCard } from './zonecard.js';
import { CrashMarks } from './marks.js';
import { GameAudio } from './audio.js';
import { initDebug } from './debug.js';
import { AUTOPILOT, autopilot } from './autopilot.js';
import { TOUCH, view } from './view.js';
import { TouchControls, AutoResolution, fullscreenTip } from './touch.js';
import { Terrain, centerX, resetTerrainCache } from './terrain.js';
import { zoneAt, ZONES } from './config.js';
import { World } from './world.js';
import { Player } from './player.js';
import { CameraRig } from './camera.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { SnowFx } from './fx.js';
import { SpeedFx } from './speedfx.js';
import { TrickFx } from './trickfx.js';
import { Achievements } from './achievements.js';
import { createEnvironment } from './scene.js';
import { Backdrop } from './backdrop.js';
import { Tuner } from './tuner.js';

// ?seed=N pins the world; otherwise every run gets a fresh random seed.
const urlSeed = new URLSearchParams(location.search).get('seed');
const pickSeed = () => (urlSeed !== null && urlSeed !== '' ? Number(urlSeed) | 0 : Math.floor(Math.random() * 1e6));

const palette = BIOMES[sectionAt(0).biome].palette;

const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('game'), antialias: true });
renderer.setPixelRatio(view.ratio); // perf: 2x retina was ~78% more pixels
renderer.setSize(view.w, view.h);
const autoRes = TOUCH ? new AutoResolution(renderer) : null; // phones start sharp and adapt
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap; // perf: soft PCF is several times the taps

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(TUNING.camFov, view.w / view.h, 0.1, 2400);
const env = createEnvironment(scene, palette);
const backdrop = new Backdrop(scene, palette);
new Tuner({ scene, env }); // ` opens the look-dev panel
const terrain = new Terrain(scene, palette);
const world = new World(scene, palette);
const player = new Player(scene, palette);
const rig = new CameraRig(camera);
const hud = new Hud();
const input = new Input();
const touch = new TouchControls(input);
const snow = new SnowFx(scene);
const focus = new THREE.Vector3();
// ragdoll pieces thump into the snow
player.onImpact = (p, k) => {
  snow.burst(p.x, p.y, p.z, 8 + k * 26, palette.spray, 2 + k * 3);
  snow.cloud(p.x, p.y, p.z, 2 + Math.round(k * 6), { color: palette.spray, size: [1.0, 3.5], alpha: 0.3, life: 1.4 });
};
// hard carves: the rider's trailing hand drags through the snow
player.onCarveDrag = (p, n) => snow.emit(p.x, p.y, p.z, n, { color: palette.spray, spread: 1.1, life: 0.5, vy: 1.6 });
const speedfx = new SpeedFx();
const trickfx = new TrickFx();
const ach = new Achievements(); // achievements, personal bests, Mountain Log data
// unlocks are not shown mid-run: the end-of-run screen reveals them (summary.unlocked)
hud.logProvider = () => ach.snapshot();

const game = {
  state: 'title', score: 0, orbs: 0, time: 0, jumpLock: false, frames: 0, shown: false,
  best: Number(localStorage.getItem('powder.best') || 0),
  TUNING, WORLD, BIOMES, SECTIONS,
  get player() { return player.s; },
  get seed() { return WORLD.seed; },
  restart: (seed) => restart('riding', seed),
  terrain, world, three: { scene, camera, renderer },
};
window.game = game;

const zoneCard = new ZoneCard();
const marks = new CrashMarks(scene);
const audio = new GameAudio();
hud.sharedAudio = () => audio.ctx;
if (TOUCH) {
  // tap the title to drop in; once the end-of-run stats are all shown, tap to ride again
  hud.el.title.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    input.anyKey = true;
    if (/Android/.test(navigator.userAgent)) { // iPhones have no page fullscreen: that's what Add to Home Screen is for
      document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
        .then(() => screen.orientation.lock?.('landscape')).catch(() => {});
    }
  });
  fullscreenTip();
  let canRestart = false; // judged when the finger lands, so the tap that finishes the stats doesn't also restart
  hud.el.crash.addEventListener('pointerdown', () => { canRestart = game.state === 'crashed' && hud.revealDone && player.s.crashTime > 0.6; });
  hud.el.crash.addEventListener('click', (e) => { if (canRestart && !e.target.closest('button')) input.press('restart'); canRestart = false; });
  document.addEventListener('visibilitychange', () => audio.pause(document.hidden || touch.paused));
}
initDebug(() => restart('riding'));

// fade the page in (instead of popping) once a couple of frames are drawn and the fonts have loaded
let fontsReady = false;
(document.fonts?.ready ?? Promise.resolve()).then(() => { fontsReady = true; });
setTimeout(() => { fontsReady = true; }, 1500); // never wait on a slow font CDN for long
function revealPage() {
  if (!fontsReady) return;
  game.shown = true;
  document.getElementById('fadein')?.classList.add('gone');
}

function restart(state, seed = pickSeed()) {
  WORLD.seed = seed;
  resetTerrainCache();
  terrain.reset();
  trickfx.reset();
  world.reset();
  zoneCard.reset();
  marks.reset();
  const z0 = DEBUG.zone ? ZONE_START - 40 : 0; // section tester: skip the warmup
  player.reset(centerX(z0), z0);
  game.score = 0;
  game.orbs = 0;
  game.state = state;
  ach.startRun(seed);
  game.jumpLock = true; // ignore the Space press that started/restarted the run
  terrain.update(z0);
  world.update(0, z0, game.time);
  rig.snap(player.s);
  hud.showCrash(false);
  hud.showTitle(state === 'title');
}

function handleEvents(ev) {
  const s = player.s;
  for (const e of ev) {
    if (e.type === 'orb') {
      game.orbs++;
      ach.onOrb();
      audio.orb();
      game.score += TUNING.orbPoints;
      snow.burst(e.x, e.y, e.z, 12, palette.orb, 3);
    } else if (e.type === 'trick') {
      const t = trickfx.land(e); // tiered screen glow, combo, FOV punch, hitstop
      const pts = Math.round(e.points * t.mult);
      game.score += pts;
      hud.trick(e.text, pts, t.tier, t.combo, t.hue);
      audio.trick(t.tier);
      ach.onTrick(e, pts, t.combo);
    } else if (e.type === 'land') {
      ach.onLand(e);
      audio.land(e.air);
      snow.burst(s.x, s.y + 0.1, s.z, Math.min(50, 10 + e.air * 30), palette.spray, 4);
      snow.cloud(s.x, s.y + 0.1, s.z, Math.min(14, 4 + Math.round(e.air * 8)), { color: palette.spray, size: [1.2, 4], alpha: 0.32, life: 1.5 });
    } else if (e.type === 'jump') {
      audio.jump(e.power);
      snow.burst(s.x, s.y + 0.1, s.z, 10 + e.power * 14, palette.spray, 2.5);
    } else if (e.type === 'crash') {
      const bh = player.rag?.boardHit;
      if (e.kind !== 'stall' && bh) marks.edgeCut(bh.x, bh.z, bh.yaw, bh.heading, Math.max(8, s.speed * 2));
      game.state = 'crashed';
      audio.crash(e.kind);
      if (e.kind !== 'stall') snow.burst(s.x, s.y + 0.5, s.z, 60, palette.spray, 5);
      game.best = Math.max(game.best, game.score);
      localStorage.setItem('powder.best', String(game.best));
      const summary = ach.onCrash(e.reason, e.kind, s); // run stats, new bests, unlocks, "almost there"
      hud.showCrash(true, e.reason, {
        distance: Math.floor(s.z - s.startZ), score: game.score, orbs: game.orbs, best: game.best,
      }, e.kind === 'stall', summary);
    }
  }
}

// continuous spray from the board edge while carving/braking; grows with speed
let sprayAcc = 0, cloudAcc = 0, wallAcc = 0;
const ICE_SPRAY = 0xe4f6ff;
function emitSpray(dt) {
  const s = player.s;
  if (game.state !== 'riding' || !s.grounded || s.speed < 1) return;
  const carve = Math.min(1, Math.abs(s.yawRate) / TUNING.turnRate);
  const speedK = Math.min(1.6, Math.max(0, (s.speed - TUNING.stallSpeed) / 18)); // keeps growing to ~37 m/s
  const fx = Math.sin(s.heading), fz = Math.cos(s.heading);
  const side = s.yawRate >= 0 ? -1 : 1; // spray flies out of the turn
  const rx = Math.cos(s.heading) * side, rz = -Math.sin(s.heading) * side;
  const big = 1 + speedK * 0.45;
  // on ice there's no powder to throw: just fine glittering shavings and a faint frost haze
  const ice = s.onIce, sprayCol = ice ? ICE_SPRAY : palette.spray, dustK = ice ? 0.12 : 1, wallK = ice ? 0.25 : 1;

  // dust trail: big soft puffs left hanging behind the board; thicker and bigger with speed
  cloudAcc += speedK * (0.6 + carve * 1.2 + (s.braking ? 1.2 : 0)) * 30 * dt * dustK;
  const nc = Math.floor(cloudAcc);
  if (nc > 0) {
    cloudAcc -= nc;
    snow.cloud(s.x - fx * 0.9, s.y + 0.15, s.z - fz * 0.9, nc, {
      color: sprayCol, vx: fx * s.speed * 0.12, vz: fz * s.speed * 0.12,
      size: [0.9 * big, 3.0 * big], alpha: 0.2 + speedK * 0.07, life: 1.2 + speedK * 0.3,
    });
  }

  // carve wall: a sheet of powder thrown out of the turn, like a rooster tail off the edge
  wallAcc += (carve * carve * speedK * 70 * dt + (s.braking ? speedK * 40 * dt : 0)) * wallK;
  const nw = Math.floor(wallAcc);
  if (nw > 0) {
    wallAcc -= nw;
    const out = 3 + s.speed * 0.28;
    snow.cloud(s.x + rx * 0.4, s.y + 0.2, s.z + rz * 0.4, nw, {
      color: sprayCol,
      vx: rx * out + fx * s.speed * 0.35, vz: rz * out + fz * s.speed * 0.35,
      size: [0.8 * big, (3.6 + carve * 2.2) * big], alpha: 0.3 + carve * 0.18, life: 1.0 + carve * 0.6,
    });
  }

  sprayAcc += speedK * (carve * 1.8 + (s.braking ? 1.6 : 0) + 0.2) * 220 * dt;
  const n = Math.floor(sprayAcc);
  if (n <= 0) return;
  sprayAcc -= n;
  snow.emit(s.x - fx * 0.5 + rx * 0.2, s.y + 0.08, s.z - fz * 0.5 + rz * 0.2, ice ? Math.ceil(n * 0.6) : n, {
    color: sprayCol, spread: ice ? 0.6 + carve * 0.5 : 1.4 + carve, life: ice ? 0.35 + carve * 0.2 : 0.6 + carve * 0.3,
    vy: ice ? 1.0 + carve * 1.2 : 2.2 + carve * 2.8,
    vx: rx * (3 + s.speed * 0.3 * carve) + fx * s.speed * 0.4, vz: rz * (3 + s.speed * 0.3 * carve) + fz * s.speed * 0.4,
  });
}

const STEP = 1 / 120;
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  if (touch.paused !== audio.paused && !document.hidden && TOUCH) audio.pause(touch.paused);
  if (touch.paused && game.shown) { last = now; return; } // held upright: wait for the phone to turn
  if (game.state === 'riding') autoRes?.frame(now - last);
  const rawDt = Math.min(0.05, (now - last) / 1000);
  const dt = rawDt * trickfx.timeScale(rawDt); // brief slow-mo after big tricks
  last = now;
  game.time += dt;
  const ev = [];
  if (!input.isDown('jump')) game.jumpLock = false;

  // Mountain Log: P/Tab toggles on the title and crash screens, Esc closes; keys don't leak through
  if (game.state !== 'riding' && input.pressed('log')) hud.toggleLog();
  else if (hud.logOpen && input.pressed('close')) hud.toggleLog(false);
  // Space during the end-of-run stats reveal fast-forwards it and never also restarts
  const revealSpace = game.state === 'crashed' && !hud.logOpen && !hud.revealDone && input.pressed('jump');
  if (revealSpace) hud.advanceReveal();
  if (game.state === 'title') {
    if (input.anyPressed() && !hud.logOpen && !input.pressed('log') && !input.pressed('close')) { game.state = 'riding'; game.jumpLock = true; hud.showTitle(false); }
  } else if (!hud.logOpen && (input.pressed('restart') || (game.state === 'crashed' && !revealSpace && player.s.crashTime > 0.6 && input.pressed('jump')))) {
    restart('riding');
  } else {
    const controls = {
      left: input.isDown('left'), right: input.isDown('right'),
      tuck: input.isDown('tuck'), brake: input.isDown('brake'),
      jump: input.isDown('jump') && !game.jumpLock,
      // the stick carves in proportion on snow; spins are all or nothing
      steer: player.s.grounded ? input.steer : Math.abs(input.steer) > 0.35 ? Math.sign(input.steer) : 0,
    };
    if (AUTOPILOT) {
      autopilot(player.s, controls, world);
      if (game.state === 'crashed' && player.s.crashTime > 2.5) restart('riding');
    }
    const n = Math.max(1, Math.ceil(dt / STEP)), h = dt / n;
    for (let i = 0; i < n; i++) {
      player.step(h, controls, ev);
      if (!player.s.crashed) {
        const hit = world.collide(player.s, ev);
        if (hit) { player.overRock = hit.type === 'rock'; player.crash(ev, hit.type === 'tree' ? 'Hugged a tree' : 'Found a rock', hit.type === 'rock' ? 0.55 : 0.15); player.overRock = false; }
      }
    }
  }
  handleEvents(ev);
  ach.update(dt, player.s, world, game.state === 'riding' && !player.s.crashed, game.score);
  zoneCard.update(dt, player.s.z, game.state === 'riding' && !player.s.crashed);
  { const ps = player.s; // wind, board scrape, music energy, zone bells
    audio.update(rawDt, { speed: ps.speed, carve: Math.abs(ps.yawRate) / TUNING.turnRate, onIce: !!ps.onIce, grounded: ps.grounded,
      braking: !!ps.braking, airTime: ps.airTime, state: game.state, crashed: ps.crashed, z: ps.z }); }

  const s = player.s;
  world.holdSpawn = terrain.update(s.z); // never build terrain and world chunks in the same frame
  world.update(dt, s.z, game.time);
  emitSpray(dt);
  snow.update(dt, camera);
  speedfx.update(dt, game.state === 'riding' && !s.crashed ? s.speed : 0, game.state === 'riding' && s.tucking && !s.crashed);
  trickfx.update(rawDt);
  player.updateVisual(dt, game.time);
  if (player.rag) { rig.watch(dt, player.focusPoint(focus)); marks.trail(player.rag.body.g.position); } // crash: camera stays, watches the tumble
  else rig.update(dt, s);
  trickfx.applyFov(camera, rig.fov);
  env.update(s, camera);
  { // dusk over the village: daylight dims so the shop windows and the light strands glow
    const zn = zoneAt(s.z), inV = zn && ZONES[zn.type].village && s.z > zn.from + 20 && s.z < zn.to - 10;
    if (game.dusk == null) game.dusk = 0;
    if (game.dusk < 0.002) { env.baseHemi = env.hemi.intensity; env.baseSun = env.sun.intensity; }
    game.dusk += ((inV ? 1 : 0) - game.dusk) * Math.min(1, rawDt * 0.9);
    if (env.baseHemi != null && game.dusk >= 0.002) {
      env.hemi.intensity = env.baseHemi * (1 - 0.42 * game.dusk);
      env.sun.intensity = env.baseSun * (1 - 0.55 * game.dusk);
    }
  }
  backdrop.update(camera, s);
  hud.update(dt, {
    distance: s.z - s.startZ, speed: s.speed, score: game.score, orbs: game.orbs, seed: WORLD.seed,
    charge: s.charging ? s.charge / TUNING.chargeTime : -1,
    boosted: TUNING.trickRaisesTopSpeed && s.boostTime > 0,
    stalling: game.state === 'riding' && s.grounded && s.speed < TUNING.stallSpeed * 1.6,
    tucking: game.state === 'riding' && s.tucking && !s.crashed, riding: game.state === 'riding' && !s.crashed,
  });
  touch.update(game.state === 'riding');
  input.endFrame();
  renderer.render(scene, camera);
  if (!game.shown && ++game.frames > 2) revealPage();
}

addEventListener('resize', () => {
  camera.aspect = view.w / view.h;
  camera.updateProjectionMatrix();
  renderer.setSize(view.w, view.h);
});

restart(AUTOPILOT ? 'riding' : 'title');
requestAnimationFrame(frame);
