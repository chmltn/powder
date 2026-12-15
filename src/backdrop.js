// backdrop.js: the distant mountains are a hand-picked painted panorama (assets/mountains-pano.png,
// generated once with an image model) on a huge cylinder band that follows the camera.
// - Mirror-tiled (A, flipped A, ...) so it wraps around 360 degrees with no seams.
// - Its flat painted sky is keyed out (compared with the sky colour at the top of the same column),
//   so the real sky dome shows through above the peaks and there is no top edge.
// - Its base dissolves into the live scene fog colour, and a little haze from the fog density sits
//   over it, so the fogged foothills (terrain.js) melt straight into it.
import * as THREE from 'three';

const URL = './assets/mountains-pano.png';
const RADIUS = 1400;          // m (camera far plane is 2400; sky dome is 1000 but draws first)
const TILES = 2;              // image repeats around the circle (even, for the mirror wrap)
const HEIGHT = 1300;          // band height (m); proportions stretch ~1.7x wide, fine for ranges
const PEAK_V = 0.7;           // where the tallest peaks sit in the image (0 bottom .. 1 top)
// Live-tunable look (the ` key opens the tuner). Haze is mixed toward the scene fog colour.
export const BACKDROP = {
  peakDeg: 11,       // how high above the horizon the tallest peaks appear
  hazeLow: 0.7,      // fog over the lower slopes / forests
  hazeHigh: 0.38,    // fog over the peaks
  fadeLo: 0.22,      // image height (0..1) below which it is pure fog...
  fadeHi: 0.6,       // ...fading in by here
  rotate: 90,        // degrees; puts the mirror seams to the sides instead of dead ahead
  saturation: 0.85,
  brightness: 1.0,
};

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 fogColor;
uniform float hazeLow;
uniform float hazeHigh;
uniform float fadeLo;
uniform float fadeHi;
uniform float saturation;
uniform float brightness;
uniform float ready;
varying vec2 vUv;
void main() {
  vec2 uv = vec2(vUv.x * ${TILES.toFixed(1)}, vUv.y);
  vec4 t = texture2D(map, uv);
  float lum = dot(t.rgb, vec3(0.299, 0.587, 0.114));
  vec3 graded = mix(vec3(lum), t.rgb, saturation) * brightness;
  // key out the painted flat sky: compare with the sky colour at the top of this column
  vec3 key = texture2D(map, vec2(uv.x, 0.95)).rgb;
  float d = distance(t.rgb, key);
  float sky = 1.0 - smoothstep(0.018, 0.06, d);
  float upper = smoothstep(0.42, 0.56, vUv.y);           // only key above the mountain bases
  float alpha = 1.0 - sky * upper;
  alpha *= 1.0 - smoothstep(0.86, 0.97, vUv.y);           // nothing survives at the very top
  // aerial perspective: the lower slopes sink into the fog, the peaks rise out of it
  float base = 1.0 - smoothstep(fadeLo, fadeHi, vUv.y);
  float haze = mix(hazeLow, hazeHigh, smoothstep(fadeHi, 0.75, vUv.y));
  vec3 col = mix(graded, fogColor, clamp(max(base, haze), 0.0, 1.0));
  gl_FragColor = vec4(col, alpha * ready);
  #include <colorspace_fragment>
}`;

export class Backdrop {
  constructor(scene, pal) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    const uniforms = {
      map: { value: null },
      fogColor: { value: new THREE.Color(pal.fog) },
      hazeLow: { value: BACKDROP.hazeLow }, hazeHigh: { value: BACKDROP.hazeHigh },
      fadeLo: { value: BACKDROP.fadeLo }, fadeHi: { value: BACKDROP.fadeHi },
      saturation: { value: BACKDROP.saturation }, brightness: { value: BACKDROP.brightness },
      ready: { value: 0 },
    };
    this.uniforms = uniforms;
    new THREE.TextureLoader().load(URL, (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.MirroredRepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.anisotropy = 8;
      uniforms.map.value = tex;
      uniforms.ready.value = 1;
    });

    const geo = new THREE.CylinderGeometry(RADIUS, RADIUS, HEIGHT, 256, 1, true);
    geo.translate(0, HEIGHT / 2, 0); // y = 0 at the band's bottom
    const mat = new THREE.ShaderMaterial({
      uniforms, vertexShader: VERT, fragmentShader: FRAG,
      side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
    });
    this.band = new THREE.Mesh(geo, mat);
    this.band.frustumCulled = false;
    this.band.renderOrder = -0.5; // after the sky dome, before everything else
    this.group.add(this.band);

  }

  update(camera) {
    const fog = this.scene.fog;
    const B = BACKDROP, u = this.uniforms;
    if (fog) {
      u.fogColor.value.copy(fog.color);
      // heavier weather = hazier mountains (relative to the default density)
      const k = Math.min(1.6, Math.max(0.4, fog.density / 0.0075));
      u.hazeLow.value = Math.min(0.97, B.hazeLow * (0.6 + 0.4 * k));
      u.hazeHigh.value = Math.min(0.95, B.hazeHigh * (0.6 + 0.4 * k));
    }
    u.fadeLo.value = B.fadeLo; u.fadeHi.value = B.fadeHi;
    u.saturation.value = B.saturation; u.brightness.value = B.brightness;
    this.band.rotation.y = (B.rotate * Math.PI) / 180;
    // put the peaks peakDeg above the camera's horizon
    const baseBelow = PEAK_V * HEIGHT - RADIUS * Math.tan((B.peakDeg * Math.PI) / 180);
    this.group.position.set(camera.position.x, camera.position.y - baseBelow, camera.position.z);
  }
}
