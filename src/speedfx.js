// speedfx.js: screen-space speed lines + vignette on a 2D overlay canvas.
// Intensity ramps from START to FULL fraction of the tuck top speed.
import { view } from './view.js';
import { TUNING } from './config.js';

const START = 0.6, FULL = 1.0;
const TUCK_START = 0.38;     // while tucking, lines start at a lower speed and run stronger
const RUSH_TIME = 0.55;      // seconds of edge rush when a tuck starts
const STREAKS = 70;
const VANISH_Y = 0.46;       // vanishing point, as a fraction of screen height
const VIGNETTE_MAX = 0.55;

export class SpeedFx {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'fx';
    Object.assign(this.canvas.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh', pointerEvents: 'none',
    });
    this.vignette = document.createElement('div');
    this.vignette.className = 'fx';
    Object.assign(this.vignette.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none', opacity: '0',
      background: 'radial-gradient(ellipse at 50% 46%, rgba(0,0,0,0) 45%, rgba(18,22,52,.85) 100%)',
    });
    const hud = document.getElementById('hud');
    document.body.insertBefore(this.vignette, hud);
    document.body.insertBefore(this.canvas, hud);
    this.ctx = this.canvas.getContext('2d');
    this.k = 0;
    this.rush = 0;
    this.wasTucking = false;
    this.drawn = false;
    this.streaks = Array.from({ length: STREAKS }, () => this.respawn({}, true));
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    this.w = view.w; this.h = view.h;
    this.canvas.width = Math.ceil(view.w * 0.5); this.canvas.height = Math.ceil(view.h * 0.5); // half-res: 4x less fill
    this.ctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
    this.diag = Math.hypot(this.w, this.h) * 0.5;
  }

  respawn(s, anywhere = false) {
    s.ang = Math.random() * Math.PI * 2;
    s.d = anywhere ? 0.3 + Math.random() * 0.9 : 0.28 + Math.random() * 0.2;
    s.v = 0.9 + Math.random() * 1.4;
    s.len = 0.05 + Math.random() * 0.1;
    s.width = 0.6 + Math.random() * 1.4;
    return s;
  }

  // speed in m/s; pass 0 when not riding. tucking: lines come in earlier and stronger.
  update(dt, speed, tucking = false) {
    const top = TUNING.tuckMaxSpeed;
    if (tucking && !this.wasTucking && speed > 4) this.rush = 1;   // wind rush on tuck start
    this.wasTucking = tucking;
    this.rush = Math.max(0, this.rush - dt / RUSH_TIME);
    const start = tucking ? TUCK_START : START;
    let target = Math.min(1, Math.max(0, (speed / top - start) / (FULL - start)));
    if (tucking) target = Math.min(1, target * 1.2 + 0.08);
    if (speed < 2) target = 0;
    this.k += (target - this.k) * (1 - Math.exp(-(tucking ? 6 : 4) * dt));
    this.vignette.style.opacity = (this.k * VIGNETTE_MAX).toFixed(3);

    const { ctx, w, h, diag } = this;
    if (this.k < 0.02 && this.rush <= 0) {
      if (this.drawn) { ctx.clearRect(0, 0, w, h); this.drawn = false; }
      return;
    }
    this.drawn = true;
    ctx.clearRect(0, 0, w, h);
    const cx = w * 0.5, cy = h * VANISH_Y, k = Math.max(this.k, this.rush * 0.55);
    ctx.lineCap = 'round';
    // edge rush: a quick burst of long streaks hugging the screen edges, fading over RUSH_TIME
    if (this.rush > 0) {
      const ra = this.rush * this.rush;
      for (let i = 0; i < 22; i++) {
        const ang = (i / 22) * Math.PI * 2 + i * 1.37;
        const d0 = 0.78 + ((i * 0.618 + (1 - this.rush) * 1.9) % 1) * 0.5;
        const r0 = d0 * diag, r1 = (d0 + 0.16) * diag;
        const dx = Math.cos(ang), dy = Math.sin(ang);
        ctx.strokeStyle = `rgba(255, 246, 232, ${(ra * 0.5).toFixed(3)})`;
        ctx.lineWidth = 1.2 + ra * 1.6;
        ctx.beginPath();
        ctx.moveTo(cx + dx * r0, cy + dy * r0);
        ctx.lineTo(cx + dx * r1, cy + dy * r1);
        ctx.stroke();
      }
    }
    for (const s of this.streaks) {
      s.d += s.v * dt * (0.6 + k * 1.6) * (0.4 + s.d);
      if (s.d > 1.35) this.respawn(s);
      const fade = Math.min(1, Math.max(0, (s.d - 0.3) / 0.25));
      const a = k * fade * 0.55;
      if (a < 0.01) continue;
      const r0 = s.d * diag, r1 = (s.d + s.len * (0.5 + k)) * diag;
      const dx = Math.cos(s.ang), dy = Math.sin(s.ang);
      ctx.strokeStyle = `rgba(250, 252, 255, ${a.toFixed(3)})`;
      ctx.lineWidth = s.width * (0.6 + k * 0.8);
      ctx.beginPath();
      ctx.moveTo(cx + dx * r0, cy + dy * r0);
      ctx.lineTo(cx + dx * r1, cy + dy * r1);
      ctx.stroke();
    }
  }
}
