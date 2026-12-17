// Touch controls (phones, landscape). Left thumb: a floating stick: sideways carves / spins, up crouches
// (harmless if it happens by accident), a deliberate pull straight down slows. The buttons do the same.
// Right thumb: crouch (the big one, speed only), jump (hold to charge, let go to jump, hold again in the
// air to flip) and slow down. A finger keeps the button it landed on until it lifts, so a thumb drifting off crouch never charges a jump. ?touch forces it on.
import { TOUCH, view } from './view.js';

const R = 52;      // px of thumb travel for a full carve
const DEAD = 7;    // px before the stick does anything
const UP = 24;     // px up: crouch
const DOWN = 34;   // px down, and more down than sideways: slow (an accidental brake can stall a run)
const RY = 44;     // px of vertical travel before the base follows the thumb
const BUTTONS = ['jump', 'tuck', 'brake'];
const NEAR = 34;   // px: a tap this close to a button counts as that button; anywhere else on the right jumps

export class TouchControls {
  constructor(input) {
    this.input = input;
    this.stick = null;        // { id, bx, by, x, y }
    this.right = new Map();   // touch id -> button
    this.paused = false;      // portrait: the game waits until the phone is turned
    if (!TOUCH) return;
    document.documentElement.classList.add('touch');

    const layer = this.layer = document.getElementById('touch');
    this.ring = document.getElementById('touch-stick');
    this.knob = document.getElementById('touch-knob');
    this.btn = Object.fromEntries(BUTTONS.map((b) => [b, document.getElementById('touch-' + b)]));

    const opt = { passive: false };
    layer.addEventListener('touchstart', (e) => { e.preventDefault(); this.sync(e); for (const t of e.changedTouches) this.begin(t); this.apply(); }, opt);
    layer.addEventListener('touchmove', (e) => { e.preventDefault(); for (const t of e.changedTouches) this.move(t); this.apply(); }, opt);
    const end = (e) => { e.preventDefault(); for (const t of e.changedTouches) this.end(t.identifier); this.sync(e); this.apply(); };
    layer.addEventListener('touchend', end, opt);
    layer.addEventListener('touchcancel', end, opt);
    addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.clear(); });
    // Safari's pinch and long-press gestures would interrupt a run
    for (const n of ['gesturestart', 'contextmenu']) document.addEventListener(n, (e) => e.preventDefault());

    const portrait = matchMedia('(orientation: portrait)');
    const turn = () => {
      this.paused = portrait.matches;
      if (this.paused) this.clear();
      // iOS can report the old size while it is still rotating
      for (const ms of [350, 1000]) setTimeout(() => dispatchEvent(new Event('resize')), ms);
    };
    portrait.addEventListener('change', turn);
    this.paused = portrait.matches;
  }

  begin(t) {
    if (t.clientX < view.w / 2) {
      if (!this.stick) this.stick = { id: t.identifier, bx: t.clientX, by: t.clientY, x: t.clientX, y: t.clientY };
      return;
    }
    const { name, gap } = this.nearest(t);
    if (gap < NEAR || name === 'tuck') this.right.set(t.identifier, name); // past crouch, in the corner, is still crouch
    else if (!this.right.size) this.right.set(t.identifier, 'jump');       // open space jumps, but not a palm beside a held button
  }

  // closest round button to a finger, and how far outside its edge the finger is (negative = inside)
  nearest(t) {
    let best = { name: 'jump', gap: Infinity };
    for (const name of BUTTONS) {
      const b = this.btn[name].getBoundingClientRect(), r = (b.right - b.left) / 2;
      const gap = Math.hypot(t.clientX - (b.left + r), t.clientY - (b.top + r)) - r;
      if (gap < best.gap) best = { name, gap };
    }
    return best;
  }

  move(t) {
    const s = this.stick;
    if (!s || s.id !== t.identifier) return;
    s.x = t.clientX; s.y = t.clientY;
    // the base trails a thumb that travels past full carve, so switching edges (or standing back up) is
    // always one short flick
    const dx = s.x - s.bx, dy = s.y - s.by;
    if (Math.abs(dx) > R) s.bx = s.x - Math.sign(dx) * R;
    if (Math.abs(dy) > RY) s.by = s.y - Math.sign(dy) * RY;
  }

  end(id) {
    if (this.stick?.id === id) this.stick = null;
    this.right.delete(id);
  }

  // drop any finger the browser no longer reports (a lost touchend must not leave a control stuck on)
  sync(e) {
    const live = new Set([...e.touches].map((t) => t.identifier));
    for (const id of [this.stick?.id, ...this.right.keys()]) if (id != null && !live.has(id)) this.end(id);
  }

  clear() { this.stick = null; this.right.clear(); this.apply(); }

  apply() {
    const v = this.input.virtual, s = this.stick;
    v.clear();
    this.input.steer = 0;
    if (s) {
      const dx = s.x - s.bx, dy = s.y - s.by;
      if (dy < -UP) v.add('tuck');
      else if (dy > DOWN && dy > Math.abs(dx)) v.add('brake');
      const a = Math.min(1, Math.max(0, Math.abs(dx) - DEAD) / (R - DEAD));
      this.input.steer = -Math.sign(dx) * a ** 1.15;   // + turns toward screen left
      this.ring.style.cssText = `left:${s.bx}px;top:${s.by}px;bottom:auto`;
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    } else {
      this.ring.style.cssText = '';
      this.knob.style.transform = '';
    }
    for (const name of this.right.values()) v.add(name);
    this.ring.classList.toggle('on', !!s);
    for (const b of BUTTONS) this.btn[b].classList.toggle('on', v.has(b));
  }

  // per frame: show the controls only while riding
  update(riding) {
    if (!TOUCH) return;
    if (riding !== this.riding) document.documentElement.classList.toggle('riding', this.riding = riding);
  }
}

// Phones heat up and slow down: step the render resolution down while frames run long, and stop as
// soon as a step doesn't help (then the limit isn't the GPU, e.g. Low Power Mode's 30 fps cap).
export class AutoResolution {
  constructor(renderer, steps = [2, 1.6, 1.3, 1.1]) {
    this.r = renderer;
    this.steps = steps.map((s) => Math.min(s, globalThis.devicePixelRatio || 1)).filter((s, i, a) => i === 0 || s < a[i - 1]);
    this.i = 0; this.n = 0; this.sum = 0; this.before = 0; this.done = false;
    this.set(this.steps[0]);
  }

  set(ratio) { view.ratio = ratio; this.r.setPixelRatio(ratio); }

  frame(ms) {
    if (this.done || ms > 250) return;
    this.n++; this.sum += ms;
    if (this.n < 120) return;
    const avg = this.sum / this.n;
    this.n = this.sum = 0;
    if (this.before && avg > this.before * 0.92) { // the last step bought nothing: undo it and leave it there
      this.i--; this.set(this.steps[this.i]); this.done = true;
      return;
    }
    this.before = 0;
    if (avg > 20.5 && this.i < this.steps.length - 1) {
      this.before = avg;
      this.set(this.steps[++this.i]);
    }
  }
}

// iPhones can't make a web page fullscreen; a home-screen app is. In Safari, say how: once as a popup on
// first load, and as a quiet line on the title and turn-sideways screens. iPhones and iPads only: never in
// the app, on Android or on a Mac. An iPad in desktop mode says Macintosh, so a "Mac" counts only when
// nothing on it can hover: a touchscreen Mac still has its trackpad (and plays with the keyboard anyway).
const SHARE = '<svg viewBox="0 0 24 24"><path d="M12 3v12M8 7l4-4 4 4M8 10H5v11h14V10h-3" /></svg>';
const TIP_KEY = 'powder.fullscreenTip';
export function fullscreenTip() {
  const ua = navigator.userAgent, $ = (id) => document.getElementById(id);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const iOS = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && matchMedia('(hover: none)').matches);
  const show = TOUCH && iOS && !installed;
  document.documentElement.classList.toggle('fs-hint', show);
  if (!show) return false;
  // Safari 26 tucks Share into the ••• menu beside the address
  const share = `<b>Share</b>${SHARE}`;
  const first = Number(/Version\/(\d+)/.exec(ua)?.[1] || 0) >= 26 ? `<b>•••</b> then ${share}` : share;
  const line = `Play fullscreen: tap ${first} then <b>Add to Home Screen</b>`;
  $('home-hint').innerHTML = line;
  $('rotate-hint').innerHTML = line;
  $('fs-steps').innerHTML = `<li>Tap ${first}</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b></li><li>Open Powder from your home screen</li>`;
  let said = null;
  try { said = localStorage.getItem(TIP_KEY); } catch {}
  if (said) return false;
  const tip = $('fs-tip');
  tip.classList.add('show');
  $('fs-tip-no').addEventListener('click', () => {
    tip.classList.remove('show');
    try { localStorage.setItem(TIP_KEY, 'no'); } catch {}
  });
  return true;
}
