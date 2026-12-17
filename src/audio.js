// Sound. Music is a generated ambient track (assets/music.mp3) looped gaplessly through WebAudio, with a
// speed-driven filter and ducking; if it can't load, a procedural ambient score plays instead. Trick and
// crash stingers are short generated clips. The physical sounds (wind, carve scrape, ice hiss, landing
// thump, jump pop, orb chime) are synthesized. The context starts on the first key or click (autoplay
// rules); M toggles mute (remembered).
import { zoneAt } from './config.js';

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const PENTA = [0, 3, 5, 7, 10];   // minor pentatonic degrees
const KEY = 62;                    // D: D dorian / minor colour
// slow progression, 16 eighth-notes per chord: Dm9 - Bbmaj7 - Fadd9 - C6/9 (all diatonic to D dorian)
const CHORDS = [
  [50, 57, 60, 64, 65],
  [46, 53, 57, 62, 65],
  [41, 53, 57, 60, 67],
  [48, 55, 62, 64, 69],
];
const BPM = 70, EIGHTH = 60 / BPM / 2;
const MASTER = 0.5;

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('powder.muted') === '1';
    this.energy = 0;
    this.lastZone = null;
    this.orbStreak = 0;
    this.lastOrbT = -9;
    this.wasCrashed = false;

    // tiny mute indicator, bottom-right above the seed
    const el = this.el = document.createElement('div');
    Object.assign(el.style, {
      position: 'fixed', right: '14px', bottom: '30px', zIndex: 30, fontSize: '12px', letterSpacing: '0.08em',
      opacity: '0.6', cursor: 'pointer', userSelect: 'none', color: '#fff', textShadow: '0 1px 4px rgba(20,25,60,0.6)',
    });
    el.id = 'mute-btn';
    el.title = 'M: mute / unmute';
    el.addEventListener('click', (e) => { e.stopPropagation(); this.start(); this.toggleMute(); });
    document.body.appendChild(el);
    this.showMute();

    addEventListener('keydown', (e) => {
      this.start();
      if (e.code === 'KeyM' && !e.repeat) this.toggleMute();
    });
    addEventListener('pointerdown', () => this.start());
    for (const n of ['pointerup', 'touchend']) addEventListener(n, () => this.start()); // a finger only unlocks audio when it lifts
  }

  showMute() { this.el.innerHTML = `${this.muted ? '🔇' : '🔊'}<span class="key"> M</span>`; }

  // phone turned to portrait or app in the background: hold the sound
  pause(on) {
    if (on === this.paused) return;
    this.paused = on;
    if (this.ctx) on ? this.ctx.suspend() : this.ctx.resume();
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('powder.muted', this.muted ? '1' : '0');
    this.showMute();
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER, this.ctx.currentTime, 0.08);
  }

  // ---------- graph ----------
  start() {
    if (this.ctx) { if (this.ctx.state !== 'running' && !this.paused) this.ctx.resume(); return; } // iOS also has 'interrupted'
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const g = (v) => { const n = ctx.createGain(); n.gain.value = v; return n; };

    this.master = g(this.muted ? 0 : MASTER);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.25;
    this.master.connect(comp); comp.connect(ctx.destination);

    this.musicBus = g(0.55); this.musicBus.connect(this.master);
    this.duck = g(0.85); this.duck.connect(this.musicBus);
    this.sfxBus = g(0.9); this.sfxBus.connect(this.master);

    // shared space: a generated reverb tail and a soft dotted-eighth echo
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(2.6);
    this.reverbOut = g(0.55); this.reverb.connect(this.reverbOut); this.reverbOut.connect(this.musicBus);
    this.delay = ctx.createDelay(2);
    this.delay.delayTime.value = EIGHTH * 1.5;
    const fb = g(0.32), dlp = ctx.createBiquadFilter();
    dlp.type = 'lowpass'; dlp.frequency.value = 2400;
    this.delay.connect(dlp); dlp.connect(fb); fb.connect(this.delay);
    this.delayOut = g(0.5); dlp.connect(this.delayOut); this.delayOut.connect(this.duck);

    // pads go through one lowpass that opens up with speed
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass'; this.padFilter.frequency.value = 650; this.padFilter.Q.value = 0.6;
    this.padFilter.connect(this.duck);
    this.padSend = g(0.35); this.padFilter.connect(this.padSend); this.padSend.connect(this.reverb);

    this.noise = this.noiseBuffer(2.5);

    // continuous: wind (noise, low/high-passed) and the board scrape (band-passed noise)
    this.windLP = ctx.createBiquadFilter(); this.windLP.type = 'lowpass'; this.windLP.frequency.value = 400; this.windLP.Q.value = 0.8;
    const windHP = ctx.createBiquadFilter(); windHP.type = 'highpass'; windHP.frequency.value = 110;
    this.windGain = g(0);
    this.loopNoise().connect(this.windLP); this.windLP.connect(windHP); windHP.connect(this.windGain); this.windGain.connect(this.sfxBus);

    this.scrapeBP = ctx.createBiquadFilter(); this.scrapeBP.type = 'bandpass'; this.scrapeBP.frequency.value = 1000; this.scrapeBP.Q.value = 0.9;
    this.scrapeGain = g(0);
    this.loopNoise().connect(this.scrapeBP); this.scrapeBP.connect(this.scrapeGain); this.scrapeGain.connect(this.sfxBus);

    this.step = 0;
    this.next = ctx.currentTime + 0.15;
    this.arpDeg = 0;

    // music track: decoded to a buffer and looped by an AudioBufferSourceNode (gapless, unlike <audio loop>)
    this.musicMode = 'loading';           // 'loading' -> 'track' | 'gen' (procedural fallback)
    this.trackFilter = ctx.createBiquadFilter();
    this.trackFilter.type = 'lowpass'; this.trackFilter.frequency.value = 7000; this.trackFilter.Q.value = 0.5;
    this.trackGain = g(0); this.trackFilter.connect(this.trackGain); this.trackGain.connect(this.duck);
    this.stingBus = g(0.75); this.stingBus.connect(this.master);   // stingers skip the music duck
    this.stings = {};
    this.loadBuffer('assets/music.mp3').then((buf) => this.startTrack(buf)).catch(() => { this.musicMode = 'gen'; });
    for (const n of ['trick', 'big', 'crash']) this.loadBuffer(`assets/sting-${n}.mp3`).then((b) => { this.stings[n] = b; }).catch(() => {});
    setTimeout(() => { if (this.musicMode === 'loading') this.musicMode = 'gen'; }, 12000); // slow network: don't sit silent
  }

  async loadBuffer(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(url + ' ' + res.status);
    return await this.ctx.decodeAudioData(await res.arrayBuffer());
  }

  // Loop the track. Any MP3 encoder padding (near-silent samples at either end) is skipped with
  // loopStart/loopEnd so the seam is sample-continuous: the file itself is a crossfaded loop.
  startTrack(buf) {
    if (this.musicMode === 'gen') this.genFadeOut();
    const d = buf.getChannelData(0), n = d.length, eps = 1e-4;
    let a = 0, b = n - 1;
    while (a < Math.min(n, 8192) && Math.abs(d[a]) < eps) a++;
    while (b > n - 8192 && Math.abs(d[b]) < eps) b--;
    const src = this.ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    src.loopStart = a / buf.sampleRate; src.loopEnd = (b + 1) / buf.sampleRate;
    src.connect(this.trackFilter);
    const t = this.ctx.currentTime;
    src.start(t, src.loopStart);
    this.trackGain.gain.setValueAtTime(0, t);
    this.trackGain.gain.linearRampToValueAtTime(1, t + 2.5);
    this.track = src;
    this.musicMode = 'track';
  }

  genFadeOut() { // the fallback score was already playing: let it fade under the track
    this.padFilter.frequency.setTargetAtTime(200, this.ctx.currentTime, 1);
  }

  sting(name, gain = 1) {
    const b = this.stings[name];
    if (!b) return false;
    const src = this.ctx.createBufferSource(), e = this.ctx.createGain();
    src.buffer = b; e.gain.value = gain;
    src.connect(e); e.connect(this.stingBus);
    src.start();
    return true;
  }

  impulse(sec) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6);
    }
    return b;
  }

  noiseBuffer(sec) {
    const ctx = this.ctx, n = Math.floor(ctx.sampleRate * sec), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  loopNoise() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise; src.loop = true;
    src.start(0, Math.random() * 2);
    return src;
  }

  // ---------- building blocks ----------
  tone(t, { f0, f1 = f0, type = 'sine', dur = 0.3, gain = 0.05, attack = 0.005, dest = this.sfxBus, send = null, sendAmt = 0 }) {
    const ctx = this.ctx, o = ctx.createOscillator(), e = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(gain, t + attack);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(e); e.connect(dest);
    if (send) { const s = ctx.createGain(); s.gain.value = sendAmt; e.connect(s); s.connect(send); }
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  hiss(t, { type = 'lowpass', f0 = 1000, f1 = f0, Q = 0.8, dur = 0.2, gain = 0.05, attack = 0.005 }) {
    const ctx = this.ctx, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), e = ctx.createGain();
    src.buffer = this.noise;
    f.type = type; f.Q.value = Q;
    f.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(gain, t + attack);
    e.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(e); e.connect(this.sfxBus);
    src.start(t, Math.random() * 2, dur + 0.05);
  }

  get now() { return this.ctx.currentTime; }

  // ---------- event SFX ----------
  jump(power = 0) {
    if (!this.ctx) return;
    const t = this.now;
    this.tone(t, { f0: 190, f1: 360 + power * 120, type: 'triangle', dur: 0.13, gain: 0.045 });
    this.hiss(t, { type: 'highpass', f0: 1800, dur: 0.09, gain: 0.025 });
  }

  land(air = 0) {
    if (!this.ctx || air < 0.15) return;
    const t = this.now, k = clamp(air / 1.4, 0, 1);
    this.tone(t, { f0: 115, f1: 46, dur: 0.22 + 0.22 * k, gain: 0.05 + 0.2 * k });
    this.hiss(t, { f0: 1100, f1: 300, dur: 0.14 + 0.16 * k, gain: 0.03 + 0.09 * k });
  }

  orb() {
    if (!this.ctx) return;
    const t = this.now;
    this.orbStreak = t - this.lastOrbT < 1.6 ? this.orbStreak + 1 : 0;
    this.lastOrbT = t;
    const s = this.orbStreak % 10, n = KEY + 12 + PENTA[s % 5] + 12 * Math.floor(s / 5);
    this.tone(t, { f0: midi(n), type: 'triangle', dur: 0.55, gain: 0.04, send: this.delay, sendAmt: 0.25 });
    this.tone(t + 0.01, { f0: midi(n + 12), dur: 0.3, gain: 0.012 });
  }

  trick(tier = 1) {
    if (!this.ctx) return;
    const t = this.now, k = clamp(tier, 0, 4);
    this.hiss(t, { type: 'bandpass', f0: 500, f1: 3400, Q: 1.4, dur: 0.38, gain: 0.05 + k * 0.015, attack: 0.08 });
    if (k >= 3 ? this.sting('big', 1) : this.sting('trick', k >= 2 ? 0.9 : 0.7)) return;
    const notes = [KEY, KEY + 3, KEY + 7, KEY + 10, KEY + 12, KEY + 15];
    for (let i = 0; i < 2 + k; i++) {
      this.tone(t + 0.06 + i * 0.065, { f0: midi(notes[Math.min(i, notes.length - 1)] + 12), type: 'triangle', dur: 1.0 + k * 0.15, gain: 0.03, send: this.reverb, sendAmt: 0.4 });
    }
  }

  crash(kind) {
    if (!this.ctx) return;
    const t = this.now;
    const sad = this.sting('crash', 0.9); // a soft descending game-over sting (generated)
    if (kind === 'stall') { // a sad little downward slide with a wobble (fallback when the sting isn't loaded)
      if (sad) return;
      const o = this.tone(t, { f0: 440, f1: 196, type: 'triangle', dur: 1.15, gain: 0.06, attack: 0.04 });
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain();
      lfo.frequency.value = 6; lg.gain.value = 9;
      lfo.connect(lg); lg.connect(o.frequency); lfo.start(t); lfo.stop(t + 1.2);
      return;
    }
    this.tone(t, { f0: 82, f1: 32, dur: 0.65, gain: 0.32 });
    this.hiss(t, { f0: 1500, f1: 260, dur: 0.5, gain: 0.16 });
    this.hiss(t + 0.03, { type: 'highpass', f0: 3200, dur: 0.32, gain: 0.04 });
  }

  zoneBell() {
    if (!this.ctx) return;
    const t = this.now, f = midi(KEY + 19);
    [[1, 1], [2, 0.35], [2.76, 0.22], [5.4, 0.08]].forEach(([m, a]) =>
      this.tone(t, { f0: f * m, dur: 2.4 / Math.sqrt(m), gain: 0.03 * a, attack: 0.004, send: this.reverb, sendAmt: 0.5 }));
  }

  // ---------- music ----------
  schedule(t) {
    const step = this.step++, e = this.energy;
    const chord = CHORDS[Math.floor(step / 16) % CHORDS.length];
    if (step % 16 === 0) this.pad(t, chord);
    // soft low pulse on the beat (every half-beat when you're flying)
    if (step % 2 === 0 || (e > 0.65 && Math.random() < e - 0.4)) {
      this.tone(t, { f0: midi(chord[0] - 12), dur: 0.55, gain: (step % 2 === 0 ? 0.09 : 0.05) * (0.6 + 0.4 * e), attack: 0.01, dest: this.duck });
    }
    // sparse pentatonic pluck, wandering by small steps
    if (Math.random() < 0.26 + 0.3 * e) this.pluck(t, 0, 0.045);
    // a second, higher voice joins at speed
    if (e > 0.45 && step % 2 === 1 && Math.random() < (e - 0.45) * 0.9) this.pluck(t, 12, 0.025);
  }

  pluck(t, up, gain) {
    this.arpDeg = clamp(this.arpDeg + Math.round((Math.random() * 2 - 1) * 2), 0, 9);
    const n = KEY + 12 * Math.floor(this.arpDeg / 5) + PENTA[this.arpDeg % 5] + up;
    this.tone(t, { f0: midi(n), type: 'triangle', dur: 0.9, gain, dest: this.duck, send: this.delay, sendAmt: 0.45 });
    this.tone(t, { f0: midi(n), dur: 0.9, gain: gain * 0.5, dest: this.reverb });
  }

  pad(t, chord) {
    const ctx = this.ctx, dur = 16 * EIGHTH, rel = 2.6;
    for (const n of chord) {
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator(), e = ctx.createGain();
        o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det + (Math.random() - 0.5) * 4;
        e.gain.setValueAtTime(0.0001, t);
        e.gain.linearRampToValueAtTime(0.016, t + 2.2);
        e.gain.setValueAtTime(0.016, t + dur);
        e.gain.linearRampToValueAtTime(0.0001, t + dur + rel);
        o.connect(e); e.connect(this.padFilter);
        o.start(t); o.stop(t + dur + rel + 0.1);
      }
    }
  }

  // ---------- per frame ----------
  // st: { speed, carve, onIce, grounded, braking, airTime, state, crashed, z }
  update(dt, st) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime, riding = st.state === 'riding' && !st.crashed;
    const sp = clamp((st.speed - 6) / 24, 0, 1.2);
    this.energy += ((riding ? Math.min(1, sp) : 0.15) - this.energy) * Math.min(1, dt * 0.8);

    if (this.musicMode === 'gen') {
      // procedural score (fallback): scheduler catches up after a hidden tab without a burst of notes
      if (this.next < now) this.next = now + 0.05;
      while (this.next < now + 0.25) { this.schedule(this.next); this.next += EIGHTH; }
      this.padFilter.frequency.setTargetAtTime(550 + this.energy * 1700, now, 0.6);
    } else if (this.musicMode === 'track') {
      // the track opens up a little as you pick up speed: ~7 kHz floor (never muffled), fully open when flying
      this.trackFilter.frequency.setTargetAtTime(7000 * Math.pow(2.7, this.energy), now, 0.5);
    }
    this.duck.gain.setTargetAtTime(st.state === 'crashed' ? 0.55 : st.state === 'title' ? 0.8 : 1, now, 0.5);

    // wind: rises with speed, a touch more in the air
    const air = !st.grounded && riding ? 1 : 0;
    this.windGain.gain.setTargetAtTime(riding ? (0.012 + Math.pow(sp, 1.5) * 0.085) * (1 + 0.35 * air) : 0.008, now, 0.15);
    this.windLP.frequency.setTargetAtTime(350 + sp * 2400 + air * 500, now, 0.2);

    // board on the snow: soft carve scrape; thin bright hiss on ice; harsher when braking
    const on = riding && st.grounded;
    const carve = clamp(st.carve, 0, 1), k = Math.min(1, sp);
    let g = on ? k * (0.012 + carve * 0.06 + (st.braking ? 0.055 : 0)) : 0;
    if (st.onIce) { this.scrapeBP.frequency.setTargetAtTime(4200 + k * 1500, now, 0.08); this.scrapeBP.Q.setTargetAtTime(3.5, now, 0.1); g *= 0.75; }
    else if (st.braking) { this.scrapeBP.frequency.setTargetAtTime(700, now, 0.08); this.scrapeBP.Q.setTargetAtTime(0.6, now, 0.1); }
    else { this.scrapeBP.frequency.setTargetAtTime(900 + k * 700 + carve * 400, now, 0.08); this.scrapeBP.Q.setTargetAtTime(0.9, now, 0.1); }
    this.scrapeGain.gain.setTargetAtTime(g, now, 0.06);

    // a gentle bell as you enter each new section
    const zone = riding ? zoneAt(st.z) : null, zi = zone ? zone.index : null;
    if (zi !== null && zi !== this.lastZone && this.lastZone !== undefined) this.zoneBell();
    this.lastZone = zi;
  }
}
