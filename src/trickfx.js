// trickfx.js: makes clean trick landings feel rewarding without hiding the view.
// A thin rectangular glow frame hugs the screen edges in ONE colour per trick, picked from a
// scale (yellow -> amber -> orange -> pink -> magenta -> purple) by how good the trick was.
// Plus a combo counter, a very small FOV nudge and a tiny hitstop on the best tricks.
import { view } from './view.js';
import { TUNING } from './config.js';

const COMBO_WINDOW = 3.2;   // seconds between landings to keep a combo going
const ATTACK = 0.07;        // frame bloom-in time (s)
const MAX_Q = 7;            // quality at which the scale tops out (purple)

// quality 1..MAX_Q -> hue from yellow (50) down through orange/pink to purple (270 = -90)
export function trickHue(q) {
  const k = (Math.min(MAX_Q, Math.max(1, q)) - 1) / (MAX_Q - 1);
  return (44 - k * 134 + 360) % 360; // golden yellow -> purple
}

export class TrickFx {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'fx';
    Object.assign(this.canvas.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none',
    });
    const hud = document.getElementById('hud');
    document.body.insertBefore(this.canvas, hud);
    this.ctx = this.canvas.getContext('2d');
    this.reset();
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    this.w = view.w; this.h = view.h;
    this.canvas.width = Math.ceil(view.w * 0.5); this.canvas.height = Math.ceil(view.h * 0.5); // half-res: 4x less fill
    this.ctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
  }

  reset() {
    this.glow = null;         // { q, hue, t, dur }
    this.combo = 0;
    this.sinceTrick = 1e9;
    this.fovOffset = 0;
    this.fovApplied = false;
    this.stopLeft = 0;
    this.drawn = false;
    if (this.ctx) this.ctx.clearRect(0, 0, this.w || 0, this.h || 0);
  }

  // e: trick event { points, flips, halves, air }. Returns { tier, combo, mult, hue } for HUD/score.
  land(e) {
    const flips = e.flips || 0, halves = e.halves || 0, air = e.air || 0;
    this.combo = this.sinceTrick < COMBO_WINDOW ? this.combo + 1 : 1;
    this.sinceTrick = 0;
    // quality: each 180 = 1, each flip = 2, flip+spin together +1, big air +1, each chained trick +1
    let q = halves + flips * 2 + (flips && halves ? 1 : 0) + (air > TUNING.bigAirTime ? 1 : 0);
    q = Math.max(1, q) + (this.combo - 1);
    const hue = trickHue(q);
    const k = Math.min(1, (q - 1) / (MAX_Q - 1));
    // a better trick never gets cut short by a weaker one still fading
    if (!this.glow || q >= this.glow.q || this.glow.t > ATTACK + this.glow.dur * 0.5) {
      this.glow = { q, k, hue, t: 0, dur: 0.9 + k * 0.7 };
    }
    this.fovOffset = Math.max(this.fovOffset, 1.8 + k * 4.2); // tasteful: ~2 to 6 degrees
    if (k >= 0.8) this.stopLeft = 0.06;                     // tiny hitstop only for the best
    const tier = k < 0.25 ? 1 : k < 0.6 ? 2 : 3;
    return { tier, combo: this.combo, mult: 1 + 0.25 * (this.combo - 1), hue };
  }

  // Multiplier for the game's dt (tiny hitstop right after the best landings). Pass the real dt.
  timeScale(rawDt) {
    if (this.stopLeft <= 0) return 1;
    this.stopLeft -= rawDt;
    return 0.5;
  }

  // Call after the camera rig has set its own FOV for the frame.
  applyFov(camera, baseFov) {
    if (this.fovOffset > 0.02) {
      camera.fov = baseFov + this.fovOffset;
      camera.updateProjectionMatrix();
      this.fovApplied = true;
    } else if (this.fovApplied) {
      camera.fov = baseFov;
      camera.updateProjectionMatrix();
      this.fovApplied = false;
    }
  }

  update(dt) {
    this.sinceTrick += dt;
    this.fovOffset *= Math.exp(-4 * dt); // eases back in over ~0.7 s
    const { ctx, w, h } = this;
    const g = this.glow;
    if (!g) {
      if (this.drawn) { ctx.clearRect(0, 0, w, h); this.drawn = false; }
      return;
    }
    g.t += dt;
    const env = g.t < ATTACK ? g.t / ATTACK : Math.max(0, 1 - (g.t - ATTACK) / g.dur);
    ctx.clearRect(0, 0, w, h);
    this.drawn = true;
    if (env <= 0 && g.t > ATTACK) { this.glow = null; return; }
    const e = env * env * (3 - 2 * env);

    // rectangular frame: a soft band on each edge, thin even for the best tricks
    const unit = Math.min(w, h) / 1000;
    const band = (34 + g.k * 46) * unit;           // ~34px to ~80px at 1000px tall
    const a = (0.75 + g.k * 0.25) * e;
    // deeper tones so even the yellow end reads against bright snow
    const col = (alpha, l = 52) => `hsla(${g.hue.toFixed(0)}, 100%, ${l}%, ${alpha.toFixed(3)})`;
    const side = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const lg = ctx.createLinearGradient(x0, y0, x1, y1);
      lg.addColorStop(0, col(a));
      lg.addColorStop(0.3, col(a * 0.7));
      lg.addColorStop(0.65, col(a * 0.25));
      lg.addColorStop(1, col(0));
      ctx.fillStyle = lg;
      ctx.fillRect(rx, ry, rw, rh);
    };
    side(0, 0, 0, band, 0, 0, w, band);               // top
    side(0, h, 0, h - band, 0, h - band, w, band);    // bottom
    side(0, 0, band, 0, 0, 0, band, h);               // left
    side(w, 0, w - band, 0, w - band, 0, band, h);    // right
    // crisp bright line right on the edge
    ctx.strokeStyle = col(Math.min(1, a * 1.2), 66);
    ctx.lineWidth = (5 + g.k * 6) * unit;
    ctx.strokeRect(0, 0, w, h);
  }
}
