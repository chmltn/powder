// tuner.js: a live look-dev panel (press ` or add ?tune to the URL). Sliders for fog, sky, light
// and the painted mountains. "Copy settings" puts the current values on the clipboard as JSON.
import GUI from 'https://cdn.jsdelivr.net/npm/lil-gui@0.19.2/+esm';
import { BACKDROP } from './backdrop.js';

export class Tuner {
  constructor({ scene, env }) {
    this.scene = scene;
    this.env = env;
    this.gui = null;
    addEventListener('keydown', (e) => {
      if (e.code === 'Backquote') this.toggle();
    });
    if (new URLSearchParams(location.search).has('tune')) this.toggle();
  }

  toggle() {
    if (!this.gui) this.build();
    else this.gui.show(this.gui._hidden);
  }

  build() {
    const { scene, env } = this;
    const sky = env.sky.material.uniforms;
    const hex = (c) => '#' + c.getHexString();
    const gui = (this.gui = new GUI({ title: 'Look (` to hide)', width: 300 }));

    const atmo = gui.addFolder('Fog');
    const fogP = { color: hex(scene.fog.color), density: scene.fog.density };
    atmo.add(fogP, 'density', 0, 0.02, 0.0002).onChange((v) => (scene.fog.density = v));
    atmo.addColor(fogP, 'color').onChange((v) => { scene.fog.color.set(v); scene.background?.set?.(v); });

    const skyF = gui.addFolder('Sky');
    const skyP = {
      top: hex(sky.top.value), mid: hex(sky.mid.value), horizon: hex(sky.horizon.value),
      bottom: hex(sky.bottom.value), sun: hex(sky.sunColor.value), sunGlow: sky.sunGlow.value,
    };
    for (const k of ['top', 'mid', 'horizon', 'bottom']) skyF.addColor(skyP, k).onChange((v) => sky[k].value.set(v));
    skyF.addColor(skyP, 'sun').onChange((v) => sky.sunColor.value.set(v));
    skyF.add(skyP, 'sunGlow', 0, 2, 0.01).onChange((v) => (sky.sunGlow.value = v));

    const light = gui.addFolder('Light');
    light.add(env.sun, 'intensity', 0, 6, 0.05).name('sun');
    light.add(env.hemi, 'intensity', 0, 4, 0.05).name('ambient (hemi)');

    const mtn = gui.addFolder('Mountains');
    mtn.add(BACKDROP, 'peakDeg', 2, 25, 0.5).name('peak height (deg)');
    mtn.add(BACKDROP, 'hazeLow', 0, 1, 0.01).name('fog on slopes');
    mtn.add(BACKDROP, 'hazeHigh', 0, 1, 0.01).name('fog on peaks');
    mtn.add(BACKDROP, 'fadeLo', 0, 1, 0.01).name('fade start');
    mtn.add(BACKDROP, 'fadeHi', 0, 1, 0.01).name('fade end');
    mtn.add(BACKDROP, 'saturation', 0, 1.5, 0.01);
    mtn.add(BACKDROP, 'brightness', 0.5, 1.5, 0.01);
    mtn.add(BACKDROP, 'rotate', 0, 360, 1).name('rotate (deg)');

    gui.add({
      copy: () => {
        const out = {
          fog: { color: fogP.color, density: +scene.fog.density.toFixed(5) },
          sky: { ...skyP, sunGlow: +sky.sunGlow.value.toFixed(2) },
          light: { sun: env.sun.intensity, hemi: env.hemi.intensity },
          mountains: { ...BACKDROP },
        };
        const json = JSON.stringify(out, null, 2);
        console.log(json);
        navigator.clipboard?.writeText(json).catch(() => {});
      },
    }, 'copy').name('Copy settings (paste to Claude)');
  }
}
