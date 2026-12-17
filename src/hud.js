// hud.js: DOM overlay. Top bar (distance, orbs | speed gauge | score), trick popup, charge bar,
// title + game-over screens. The speed gauge is an SVG arc with a small canvas flame that grows
// and heats up with speed, flares when you tuck, and the whole gauge shakes near top speed.
import { TUNING } from './config.js';
import { TIERS, fmtValue } from './achievements.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// gauge geometry (SVG units, viewBox 210 x 142): 240-degree arc around (CX, CY)
const CX = 105, CY = 88, R = 78, A0 = 150, SWEEP = 240;
const FLAME_MAX = 90;          // flame particles alive at once
const SHAKE_PX = 3.2;          // max gauge jitter at top speed

export class Hud {
  constructor() {
    this.el = {
      dist: $('hud-dist'), speed: $('hud-speed'), score: $('hud-score'), orbs: $('hud-orbs'),
      speedStat: $('stat-speed'), seed: $('hud-seed'),
      arc: $('hud-arc'), head: $('hud-head'), ticks: $('hud-ticks'), flame: $('hud-flame'),
      trick: $('hud-trick'), charge: $('hud-charge'), chargeFill: $('hud-charge-fill'),
      title: $('overlay-title'), crash: $('overlay-crash'),
      crashTitle: $('crash-title'), crashReason: $('crash-reason'), crashStats: $('crash-stats'),
    };
    this.trickTimer = 0;
    this.last = {};
    // achievements / Mountain Log
    this.logOpen = false;
    this.logProvider = null;   // () => achievements snapshot
    this.rv = null;            // end-of-run reveal state (see showCrash)
    this.audio = null;         // lazy WebAudio context for reveal blips
    // a click on the crash screen fast-forwards the reveal (buttons keep their own action)
    this.el.crash.addEventListener('click', (e) => { if (!e.target.closest('button')) this.advanceReveal(); });
    const btn = (id, fn) => $(id)?.addEventListener('click', (e) => { e.currentTarget.blur(); fn(); });
    btn('btn-log-title', () => this.toggleLog(true));
    btn('btn-log-crash', () => this.toggleLog(true));
    btn('btn-log-close', () => this.toggleLog(false));
    this.flameCtx = this.el.flame.getContext('2d');
    this.flames = [];
    this.flameAcc = 0;
    this.prevSpeed = 0;
    this.accel = 0;
    this.fShown = 0;
    this.t = 0;
    this.buildTicks();
  }

  buildTicks() {
    const ns = 'http://www.w3.org/2000/svg';
    for (let i = 0; i <= 8; i++) {
      const a = ((A0 + (SWEEP * i) / 8) * Math.PI) / 180;
      const r0 = R - 12, r1 = R - (i % 2 ? 15 : 18);
      const l = document.createElementNS(ns, 'line');
      l.setAttribute('class', 'tick');
      l.setAttribute('x1', (CX + Math.cos(a) * r0).toFixed(1));
      l.setAttribute('y1', (CY + Math.sin(a) * r0).toFixed(1));
      l.setAttribute('x2', (CX + Math.cos(a) * r1).toFixed(1));
      l.setAttribute('y2', (CY + Math.sin(a) * r1).toFixed(1));
      this.el.ticks.appendChild(l);
    }
  }

  set(key, text) {
    if (this.last[key] !== text) { this.last[key] = text; this.el[key].textContent = text; }
  }

  toggle(cls, on) {
    const k = 'c_' + cls;
    if (this.last[k] !== on) { this.last[k] = on; this.el.speedStat.classList.toggle(cls, on); }
  }

  // point on the gauge arc at fraction f (0..1), in SVG units
  arcPoint(f) {
    const a = ((A0 + SWEEP * f) * Math.PI) / 180;
    return [CX + Math.cos(a) * R, CY + Math.sin(a) * R, a];
  }

  update(dt, d) {
    this.t += dt;
    this.set('dist', `${Math.max(0, Math.floor(d.distance))} m`);
    this.set('speed', `${Math.round(d.speed * 3.6)}`);
    this.set('score', `${d.score}`);
    this.set('orbs', `${d.orbs}`);
    this.set('seed', `seed ${d.seed}`);
    this.el.charge.classList.toggle('show', d.charge >= 0);
    if (d.charge >= 0) this.el.chargeFill.style.width = `${Math.round(d.charge * 100)}%`;
    if (this.trickTimer > 0) {
      this.trickTimer -= dt;
      if (this.trickTimer <= 0) this.el.trick.classList.remove('show');
    }
    this.updateGauge(dt, d);
  }

  updateGauge(dt, d) {
    const top = TUNING.tuckMaxSpeed + (TUNING.trickRaisesTopSpeed ? TUNING.trickTopSpeedBonus : 0);
    const f = clamp(d.speed / top, 0, 1);
    this.fShown += (f - this.fShown) * (1 - Math.exp(-12 * dt));
    const fs = this.fShown;

    // acceleration (smoothed) -> trend arrow
    if (dt > 0) {
      const a = (d.speed - this.prevSpeed) / dt;
      this.accel += (clamp(a, -30, 30) - this.accel) * (1 - Math.exp(-5 * dt));
    }
    this.prevSpeed = d.speed;
    const riding = d.riding !== false;
    this.toggle('rising', riding && this.accel > 0.7 && !d.stalling);
    this.toggle('falling', riding && this.accel < -2.5 && !d.stalling);
    this.toggle('tucking', !!d.tucking);
    this.toggle('boost', !!d.boosted);
    this.toggle('stalling', !!d.stalling);

    // arc fill + glowing head
    const dash = `${(fs * 100).toFixed(1)} 100`;
    if (this.last.dash !== dash) {
      this.last.dash = dash;
      this.el.arc.setAttribute('stroke-dasharray', dash);
      const [hx, hy] = this.arcPoint(fs);
      this.el.head.setAttribute('cx', hx.toFixed(1));
      this.el.head.setAttribute('cy', hy.toFixed(1));
    }

    // shake: nothing below ~55% of the gauge, ramps to SHAKE_PX at the top (more while tucking)
    const sk = clamp((fs - 0.55) / 0.45, 0, 1) * (d.tucking ? 1.25 : 1) * (riding ? 1 : 0);
    if (sk > 0.01) {
      const amp = SHAKE_PX * sk * sk, t = this.t;
      const x = (Math.sin(t * 61.3) + Math.sin(t * 37.9) * 0.6) * 0.6 * amp;
      const y = (Math.sin(t * 53.1 + 1.7) + Math.sin(t * 29.3) * 0.5) * 0.6 * amp;
      this.el.speedStat.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${(x * 0.25).toFixed(2)}deg)`;
      this.shaking = true;
    } else if (this.shaking) {
      this.el.speedStat.style.transform = '';
      this.shaking = false;
    }

    this.updateFlame(dt, fs, d, riding);
  }

  // flame licking up off the arc behind the head; intensity from speed, flares on tuck/boost
  updateFlame(dt, fs, d, riding) {
    const ctx = this.flameCtx, S = 2, OY = 40; // canvas is 2x the CSS size and starts 40px above the gauge
    let inten = clamp((fs - 0.3) / 0.6, 0, 1);
    if (d.tucking) inten = Math.min(1.3, inten + 0.35);
    if (d.boosted) inten = Math.min(1.5, inten + 0.4);
    if (!riding || d.stalling) inten = 0;
    const heat = clamp(fs * 1.1 + (d.boosted ? 0.35 : 0) + (d.tucking ? 0.1 : 0), 0, 1.3);

    this.flameAcc += inten * 150 * dt;
    while (this.flameAcc >= 1 && this.flames.length < FLAME_MAX) {
      this.flameAcc -= 1;
      const ff = clamp(fs - Math.random() * 0.14, 0, 1);  // along the arc just behind the head
      const [x, y, a] = this.arcPoint(ff);
      const nx = Math.cos(a), ny = Math.sin(a);            // outward normal
      const sp = 18 + Math.random() * 26 * (0.6 + inten);
      this.flames.push({
        x, y, vx: nx * sp * 0.6 + (Math.random() - 0.5) * 10, vy: ny * sp * 0.6 - sp * 0.8,
        life: 0.3 + Math.random() * 0.35 * (0.7 + inten), age: 0,
        size: (3 + Math.random() * 5) * (0.7 + inten * 0.6), heat: heat * (0.85 + Math.random() * 0.3),
      });
    }
    if (this.flameAcc >= 1) this.flameAcc = 0;

    if (!this.flames.length) {
      if (this.flameDrawn) { ctx.clearRect(0, 0, 420, 364); this.flameDrawn = false; }
      return;
    }
    this.flameDrawn = true;
    ctx.clearRect(0, 0, 420, 364);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const p = this.flames[i];
      p.age += dt;
      if (p.age >= p.life) { this.flames.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      p.vy -= 30 * dt;                                     // buoyancy
      p.vx += (Math.random() - 0.5) * 60 * dt;             // flicker
      const k = p.age / p.life, r = p.size * (1 - k * 0.65) * S;
      const [cr, cg, cb] = flameColor(p.heat, k);
      const px = p.x * S, py = (p.y + OY) * S;
      const g = ctx.createRadialGradient(px, py, 0, px, py, r);
      const al = (1 - k) * 0.75;
      g.addColorStop(0, `rgba(${cr},${cg},${cb},${al.toFixed(3)})`);
      g.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(px - r, py - r, r * 2, r * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // tier 1..3 (from trickfx) colours and scales the popup; combo > 1 adds a combo line
  trick(text, points, tier = 1, combo = 1, hue = 50) {
    const el = this.el.trick;
    el.style.setProperty('--tc', `hsl(${Math.round(hue)}, 95%, 64%)`);
    const comboLine = combo > 1 ? `<em>×${combo} combo</em>` : '';
    el.innerHTML = `${text}<span>+${points}</span>${comboLine}`;
    el.classList.remove('show', 'tier-1', 'tier-2', 'tier-3');
    void el.offsetWidth; // restart the transition/animation
    el.classList.add('show', `tier-${tier}`);
    this.trickTimer = tier === 3 ? 2.6 : tier === 2 ? 2.1 : 1.7;
  }

  showTitle(show) {
    this.el.title.classList.toggle('hidden', !show);
  }

  // ---------------- end-of-run screen: a paced reveal ----------------
  // Title, then each stat counts up with a pop (NEW BEST stamps slam in), then this run's unlocks
  // appear one by one, then "almost there" bars fill, then the ride-again prompt. Auto-advances;
  // Space / click finishes the current step, a second press skips to the end (advanceReveal).
  // stats: legacy { distance, score, orbs, best }; summary: from Achievements.finish()
  showCrash(show, reason = '', stats = null, stalled = false, summary = null) {
    this.el.crash.classList.toggle('hidden', !show);
    this.stopReveal();
    if (!show) return;
    const ov = this.el.crash;
    ov.querySelectorAll('.rv.show').forEach((e) => e.classList.remove('show'));
    this.el.crashTitle.textContent = stalled ? 'Stalled' : 'Wipeout';
    this.el.crashReason.textContent = reason;

    const steps = [];
    const reveal = (el, dur = 0.3, wait = 0.15, sound = 'tick') => steps.push({
      dur, wait, start: () => { el.classList.add('show'); if (sound) this.blip(sound); },
      finish: () => el.classList.add('show'),
    });
    reveal(this.el.crashTitle, 0.38, 0, 'thud');
    reveal(this.el.crashReason, 0.25, 0.1, null);

    // stat cells: `to` counts up through `f`; `html` is shown as-is
    let cells;
    if (summary) {
      const r = summary.run, nb = summary.newBest;
      const n = (v) => Math.round(v).toLocaleString();
      cells = [
        { label: 'Distance', to: r.distance, f: (v) => `${n(v)} m`, nb: nb.distance },
        { label: 'Score', to: r.score, f: n, nb: nb.score },
        { label: 'Top speed', to: r.topSpeed, f: (v) => `${Math.round(v)} km/h`, nb: nb.topSpeed },
        { label: 'Longest air', to: r.longestAir, f: (v) => `${v.toFixed(1)} s`, nb: nb.air },
        { label: 'Best trick', html: r.trick ? `${esc(r.trick.text)} <small>+${r.trick.points}</small>` : '—', nb: nb.trick, cls: 'wide' },
        r.combo > 1 ? { label: 'Biggest combo', to: r.combo, f: (v) => `×${Math.round(v)}`, nb: nb.combo }
          : { label: 'Biggest combo', html: '—' },
        { label: 'Orbs', to: r.orbs, f: (v) => `${Math.round(v)} <small>/ ${r.orbsTotal}</small>`, nb: nb.orbs },
        { label: 'Near misses', to: r.near, f: (v) => `${Math.round(v)}`, nb: nb.near },
        { label: 'Zones cleared', to: r.zones, f: (v) => `${Math.round(v)}`, nb: nb.zones,
          sub: r.zoneNames.length ? r.zoneNames.join(', ') : '' },
      ];
    } else {
      stats = stats || { distance: 0, score: 0, orbs: 0, best: 0 };
      cells = [
        { label: 'Distance', html: `${stats.distance} m` }, { label: 'Score', html: stats.score },
        { label: 'Orbs', html: stats.orbs }, { label: 'Best', html: stats.best },
      ];
    }
    this.el.crashStats.innerHTML = cells.map((c) =>
      cell(c.label, c.to !== undefined ? c.f(0) : c.html, c.nb, `${c.cls || ''} rv`, c.sub)).join('');
    [...this.el.crashStats.children].forEach((el, i) => {
      const c = cells[i], b = el.querySelector('b'), stamp = el.querySelector('.nb');
      const pop = () => { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); };
      const counts = c.to !== undefined && c.to > 0;
      let last = -1;
      steps.push({
        dur: counts ? clamp(0.16 + Math.log10(c.to + 1) * 0.06, 0.2, 0.42) : 0.16,
        wait: stamp ? 0.34 : 0.12,
        start: () => { el.classList.add('show'); if (!counts) { pop(); this.blip('tick'); } },
        tick: counts ? (p) => {
          const v = c.to * (1 - Math.pow(1 - p, 3));
          b.innerHTML = c.f(v);
          const step = Math.floor(p * 9); // ~9 soft ticks per count, rising in pitch
          if (step !== last) { last = step; this.blip('tick', p); }
        } : null,
        finish: () => {
          el.classList.add('show');
          if (counts) { b.innerHTML = c.f(c.to); pop(); }
          if (stamp && !stamp.classList.contains('slam')) { stamp.classList.add('slam'); this.blip('stamp'); }
        },
      });
    });

    // achievements unlocked this run: one at a time, bigger, with a shine
    const un = summary ? summary.unlocked : [];
    const unH = $('crash-unlocked-h'), unBox = $('crash-unlocked');
    unH.style.display = un.length ? '' : 'none';
    unBox.innerHTML = un.map((d) =>
      `<div class="unl rv">${badge(d)}<b>${esc(d.name)}</b><span>${esc(d.desc)}</span></div>`).join('');
    if (un.length) {
      reveal(unH, 0.25, 0.1, null);
      const fast = un.length > 6; // a big first run shouldn't take forever
      [...unBox.children].forEach((el, i) => steps.push({
        dur: fast ? 0.32 : 0.5, wait: fast ? 0.06 : 0.14,
        start: () => { el.classList.add('show'); this.blip('chime', i); },
        finish: () => el.classList.add('show'),
      }));
    }

    // "almost there": the bars fill from empty
    const al = summary ? summary.almost : [];
    const alH = $('crash-almost-h'), alBox = $('crash-almost');
    alH.style.display = al.length ? '' : 'none';
    alBox.innerHTML = al.map((x) =>
      `<div class="almost rv">${badge(x.def, true)}<div class="meta">${esc(x.def.name)}<small>${esc(x.def.desc)}</small>` +
      `<div class="bar"><i style="width:0"></i></div></div>` +
      `<span class="bar-num">${progressText(x.def, x.value)}</span></div>`).join('');
    if (al.length) {
      reveal(alH, 0.25, 0.1, null);
      [...alBox.children].forEach((el, i) => {
        const fill = () => { el.querySelector('.bar > i').style.width = `${(al[i].p * 100).toFixed(1)}%`; };
        steps.push({
          dur: 0.45, wait: 0.1,
          start: () => { el.classList.add('show'); requestAnimationFrame(fill); this.blip('tick', 0.3); },
          finish: () => { el.classList.add('show'); fill(); },
        });
      });
    }

    $('crash-skip').classList.remove('gone');
    this.rv = { steps, i: -1, t: 0, delay: 0.5, presses: 0, done: false, raf: 0, last: performance.now() };
    if (!summary) { this.skipReveal(); return; } // legacy: show it all at once
    const loop = (now) => {
      const rv = this.rv;
      if (!rv || rv.done) return;
      const dt = Math.min(0.1, (now - rv.last) / 1000);
      rv.last = now;
      if (rv.delay > 0) rv.delay -= dt; // let the crash land and the overlay fade in first
      else {
        if (rv.i < 0) this.nextStep();
        const st = rv.steps[rv.i];
        rv.t += dt;
        if (st) {
          if (st.tick && rv.t < st.dur) st.tick(rv.t / st.dur);
          if (rv.t >= st.dur + st.wait) { st.finish(); this.nextStep(); }
        }
      }
      if (this.rv && !this.rv.done) this.rv.raf = requestAnimationFrame(loop);
    };
    this.rv.raf = requestAnimationFrame(loop);
  }

  // true once everything is shown (or no reveal is running): Space may restart
  get revealDone() { return !this.rv || this.rv.done; }

  nextStep() {
    const rv = this.rv;
    rv.i++;
    rv.t = 0;
    if (rv.i >= rv.steps.length) return this.endReveal();
    rv.steps[rv.i].start();
  }

  // Space / click: the first press finishes the current step, a second press skips to the end.
  // Presses during the opening beat (crash still landing) are ignored so mashing Space doesn't skip.
  advanceReveal() {
    const rv = this.rv;
    if (!rv || rv.done || rv.delay > 0.2) return;
    if (++rv.presses >= 2) return this.skipReveal();
    rv.delay = 0;
    if (rv.i < 0) this.nextStep();
    if (rv.done) return;
    rv.steps[rv.i].finish();
    this.nextStep();
  }

  skipReveal() {
    const rv = this.rv;
    if (!rv || rv.done) return;
    for (let i = Math.max(0, rv.i); i < rv.steps.length; i++) rv.steps[i].finish();
    this.endReveal();
  }

  endReveal() {
    const rv = this.rv;
    rv.done = true;
    rv.i = rv.steps.length;
    cancelAnimationFrame(rv.raf);
    $('crash-prompt').classList.add('show');
    $('btn-log-crash').classList.add('show');
    $('crash-skip').classList.add('gone');
  }

  stopReveal() {
    if (this.rv) cancelAnimationFrame(this.rv.raf);
    this.rv = null;
  }

  // tiny synthesized blips for the reveal: 'tick' (p 0..1 raises pitch), 'stamp', 'chime' (n = index), 'thud'
  blip(kind, p = 0) {
    try {
      // share the game's context once it is running: iOS only unlocks a context from a tap
      const ac = this.sharedAudio?.() || (this.audio ??= new (window.AudioContext || window.webkitAudioContext)());
      if (ac.state === 'suspended') ac.resume();
      const t0 = ac.currentTime;
      const tone = (freq, at, len, vol, type = 'sine') => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t0 + at);
        g.gain.setValueAtTime(0, t0 + at);
        g.gain.linearRampToValueAtTime(vol, t0 + at + 0.006);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
        o.connect(g).connect(ac.destination);
        o.start(t0 + at);
        o.stop(t0 + at + len + 0.02);
      };
      if (kind === 'tick') tone(620 + p * 520, 0, 0.05, 0.03, 'triangle');
      else if (kind === 'stamp') { tone(180, 0, 0.16, 0.09, 'triangle'); tone(1240, 0.01, 0.12, 0.035); }
      else if (kind === 'chime') { const f = 660 * Math.pow(2, (p % 5) / 12); tone(f, 0, 0.35, 0.05); tone(f * 1.5, 0.08, 0.45, 0.04); }
      else if (kind === 'thud') tone(110, 0, 0.3, 0.08, 'sine');
    } catch { /* audio unavailable: stay silent */ }
  }

  // ---------------- Mountain Log ----------------
  toggleLog(open = !this.logOpen) {
    const ov = $('overlay-log');
    if (!ov) return;
    if (open && this.logProvider) this.renderLog(this.logProvider());
    this.logOpen = open;
    ov.classList.toggle('hidden', !open);
  }

  renderLog(d) {
    const B = d.best, L = d.life;
    $('log-count').textContent = `${d.count} / ${d.total} achievements`;
    $('log-mountain').innerHTML = mountainSvg(B.distance || 0, d.runs);
    const km = (m) => `${(m / 1000).toFixed(m >= 100000 ? 0 : 1)} km`;
    const mins = Math.round((L.time || 0) / 60);
    $('log-life').innerHTML =
      `<div class="h">Lifetime</div>` +
      lcell('Runs', (L.runs || 0).toLocaleString()) + lcell('Total distance', km(L.distance || 0)) +
      lcell('Time on snow', mins < 60 ? `${mins} min` : `${(mins / 60).toFixed(1)} h`) +
      lcell('Tricks landed', (L.tricks || 0).toLocaleString()) + lcell('Orbs collected', (L.orbs || 0).toLocaleString()) +
      lcell('Near misses', (L.nearMisses || 0).toLocaleString()) +
      `<div class="h">Personal bests</div>` +
      lcell('Best distance', `${(B.distance || 0).toLocaleString()} m`) + lcell('Best score', (B.score || 0).toLocaleString()) +
      lcell('Top speed', `${B.topSpeed || 0} km/h`) + lcell('Longest air', `${(B.longestAir || 0).toFixed(1)} s`) +
      lcell('Biggest combo', B.combo > 1 ? `×${B.combo}` : '—') + lcell('Orbs in a run', B.orbsRun || 0) +
      lcell('Best trick', B.trick ? `${esc(B.trick.text)} <small>+${B.trick.points}</small>` : '—', 'wide') +
      lcell('Best orb streak', B.streak || 0);
    const list = d.list.slice().sort((a, b) => (b.unlocked - a.unlocked) || (b.p - a.p));
    $('log-badges').innerHTML = list.map(({ def, unlocked, at, p, value }) => {
      const tier = TIERS[def.tier];
      const hidden = def.funny && !unlocked;
      const body = unlocked
        ? `<span>${esc(def.desc)}</span><div class="tier">${tier.name} · ${new Date(at).toLocaleDateString()}</div>`
        : hidden ? `<span>A secret. Keep riding…</span>`
        : `<span>${esc(def.desc)}</span>` + (def.goal > 1
          ? `<div class="bar"><i style="width:${(p * 100).toFixed(1)}%"></i></div><div class="bar-num">${progressText(def, value)}</div>` : '');
      return `<div class="card ${unlocked ? 'on' : 'off'}" style="--tier:${tier.color}">${badge(def, !unlocked, hidden)}` +
        `<div class="meta"><b>${hidden ? '???' : esc(def.name)}</b>${body}</div></div>`;
    }).join('');
  }
}

// ---------------- small render helpers ----------------
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function cell(label, value, isNew = false, cls = '', sub = '') {
  return `<div class="cell ${cls}"><b>${value}</b>${label}${sub ? `<small style="text-transform:none;letter-spacing:0;opacity:.7">${esc(sub)}</small>` : ''}` +
    `${isNew ? '<span class="nb">NEW BEST</span>' : ''}</div>`;
}
function lcell(label, value, cls = '') { return `<div class="cell ${cls}">${label}<b>${value}</b></div>`; }

function badge(def, locked = false, hidden = false) {
  return `<div class="badge ${locked ? 'locked' : ''}" style="--tier:${TIERS[def.tier].color}"><span>${hidden ? '?' : def.icon}</span></div>`;
}

function progressText(def, value) {
  const v = Math.min(value, def.goal);
  if (def.fmt === 'km') return `${fmtValue(v, 'km')} / ${fmtValue(def.goal, 'km')}`;
  if (def.fmt === 'm') return `${fmtValue(v, 'm')} / ${fmtValue(def.goal, 'm')}`;
  if (def.fmt === 's') return `${(+v).toFixed(1)} / ${def.goal} s`;
  if (def.fmt === 'kmh') return `${Math.round(v)} / ${def.goal} km/h`;
  return `${Math.floor(v).toLocaleString()} / ${def.goal.toLocaleString()}`;
}

// A stylised mountain whose summit is your best-ever distance. Past runs are little flags on the
// ridge at the height they reached; milestones above the summit are dashed goals in the sky.
function mountainSvg(best, runs) {
  const W = 340, H = 400, base = 372, top = 40;
  const MILES = [250, 500, 1000, 2500, 5000, 10000, 20000, 42195];
  const next = MILES.find((m) => m > best * 1.05) || best * 1.25;
  const scale = Math.max(next, 500);
  const y = (d) => base - (Math.min(d, scale) / scale) * (base - top);
  const peakY = Math.min(base - 60, y(Math.max(best, scale * 0.12)));
  const px = 178;
  // ridge points (deterministic jag)
  const ridge = (x0, x1, n, seed) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, jag = i === 0 || i === n ? 0 : Math.sin(i * 12.9898 + seed) * 7 * (1 - t * 0.6);
      pts.push([x0 + (x1 - x0) * t + jag * 0.6, base + (peakY - base) * t + jag]);
    }
    return pts;
  };
  const left = ridge(8, px, 9, 1.3), right = ridge(W - 6, px, 8, 4.1).reverse();
  const all = [...left, ...right];
  const poly = all.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  // snow cap: the top 28% of the mountain
  const capY = peakY + (base - peakY) * 0.28;
  const capPts = all.filter((p) => p[1] <= capY + 0.01);
  const xAtCap = (pts) => { // where the ridge crosses capY
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      if ((ay - capY) * (by - capY) <= 0) return ax + ((capY - ay) / (by - ay || 1)) * (bx - ax);
    }
    return pts[0][0];
  };
  const capL = xAtCap(left), capR = xAtCap(right.slice().reverse());
  let cap = `${capL.toFixed(1)},${capY.toFixed(1)} ` + capPts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ') + ` ${capR.toFixed(1)},${capY.toFixed(1)}`;
  for (let i = 5; i >= 1; i--) { // drippy snow edge
    const x = capR + (capL - capR) * (i / 6);
    cap += ` ${x.toFixed(1)},${(capY + (i % 2 ? 9 : 3)).toFixed(1)}`;
  }
  // x on the left ridge at a given height
  const ridgeX = (yy) => {
    for (let i = 1; i < left.length; i++) {
      const [ax, ay] = left[i - 1], [bx, by] = left[i];
      if (yy <= ay && yy >= by) return ax + ((yy - ay) / (by - ay || 1)) * (bx - ax);
    }
    return px;
  };
  let svg = `<defs>
    <linearGradient id="lmSky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a4570"/><stop offset=".7" stop-color="#8e98bd"/><stop offset="1" stop-color="#d3cdd8"/></linearGradient>
    <linearGradient id="lmRock" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6c78a8"/><stop offset="1" stop-color="#2f3760"/></linearGradient>
    <linearGradient id="lmBack" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9aa3c8"/><stop offset="1" stop-color="#c9c6d8"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" rx="16" fill="url(#lmSky)"/>`;
  // milestone lines
  for (const m of MILES) {
    if (m > scale) break;
    const yy = y(m), reached = best >= m;
    svg += `<line x1="14" x2="${W - 14}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="#fff" stroke-opacity="${reached ? 0.25 : 0.45}" stroke-dasharray="${reached ? '2 4' : '6 5'}"/>` +
      `<text x="${W - 16}" y="${(yy - 5).toFixed(1)}" text-anchor="end" font-size="11" fill="#fff" fill-opacity="${reached ? 0.55 : 0.9}" letter-spacing="1">${m >= 1000 ? (m / 1000) + ' km' : m + ' m'}${reached ? ' ✓' : ''}</text>`;
  }
  // back range + main mountain + snow
  svg += `<polygon points="0,${base} 60,${base - 70} 110,${base - 40} 250,${base - 110} ${W},${base - 50} ${W},${base}" fill="url(#lmBack)" opacity=".55"/>`;
  svg += `<polygon points="${poly}" fill="url(#lmRock)"/>`;
  svg += `<polygon points="${cap}" fill="#f3eef6" opacity=".95"/>`;
  svg += `<rect x="0" y="${base}" width="${W}" height="${H - base}" fill="#d3cdd8"/>`;
  // past runs: small flags on the ridge (newest brightest)
  const recent = runs.slice(-15);
  recent.forEach((r, i) => {
    const age = (recent.length - 1 - i) / Math.max(1, recent.length - 1);
    const yy = Math.max(peakY + 4, y(r.distance)), xx = ridgeX(yy) + ((i % 3) - 1) * 4;
    const latest = i === recent.length - 1;
    const col = latest ? '#ff8a5b' : '#9fe6dc';
    svg += `<g opacity="${(1 - age * 0.6).toFixed(2)}"><line x1="${xx.toFixed(1)}" y1="${yy.toFixed(1)}" x2="${xx.toFixed(1)}" y2="${(yy - 14).toFixed(1)}" stroke="#fff" stroke-width="1.3"/>` +
      `<polygon points="${xx.toFixed(1)},${(yy - 14).toFixed(1)} ${(xx - 9).toFixed(1)},${(yy - 10.5).toFixed(1)} ${xx.toFixed(1)},${(yy - 7).toFixed(1)}" fill="${col}"/></g>`;
    if (latest) svg += `<text x="${(xx - 12).toFixed(1)}" y="${(yy - 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#ffd2bd">last · ${r.distance.toLocaleString()} m</text>`;
  });
  // summit flag = best ever
  if (best > 0) {
    svg += `<line x1="${px}" y1="${peakY}" x2="${px}" y2="${peakY - 30}" stroke="#fff" stroke-width="2"/>` +
      `<polygon points="${px},${peakY - 30} ${px + 22},${peakY - 24} ${px},${peakY - 17}" fill="#ffd36b"/>` +
      `<text x="${px + 26}" y="${peakY - 20}" font-size="13" font-weight="700" fill="#ffe7a8">${best.toLocaleString()} m</text>` +
      `<text x="${px + 26}" y="${peakY - 7}" font-size="9" letter-spacing="2" fill="#fff" fill-opacity=".75">BEST</text>`;
  } else {
    svg += `<text x="${W / 2}" y="${base - 90}" text-anchor="middle" font-size="13" fill="#fff" fill-opacity=".85">ride to plant your first flag</text>`;
  }
  return svg;
}

// heat 0..1.3, age k 0..1 -> rgb. Cool flames: deep orange -> yellow; hot: yellow-white -> blue-white.
function flameColor(heat, k) {
  const h = heat * (1 - k * 0.5);
  let r, g, b;
  if (h < 0.6) { const t = h / 0.6; r = 255; g = 90 + 110 * t; b = 30 + 20 * t; }
  else if (h < 1.0) { const t = (h - 0.6) / 0.4; r = 255; g = 200 + 45 * t; b = 50 + 150 * t; }
  else { const t = Math.min(1, (h - 1.0) / 0.3); r = 255 - 85 * t; g = 245 - 15 * t; b = 200 + 55 * t; }
  return [r | 0, g | 0, b | 0];
}
