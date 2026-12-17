// scene.js: atmosphere: gradient sky dome, exponential fog, warm sun + hemisphere light.
import * as THREE from 'three';
import { TOUCH } from './view.js';

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 top;
uniform vec3 mid;
uniform vec3 horizon;
uniform vec3 bottom;
uniform vec3 sunColor;
uniform vec3 sunDir;
uniform float sunGlow;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(horizon, mid, smoothstep(0.0, 0.18, h));
  col = mix(col, top, smoothstep(0.15, 0.65, h));
  col = mix(col, bottom, 1.0 - smoothstep(-0.3, 0.0, h));
  float s = max(dot(d, normalize(sunDir)), 0.0);
  col += sunColor * (pow(s, 400.0) * 1.5 + pow(s, 24.0) * 0.35 + pow(s, 4.0) * 0.12) * sunGlow;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function createEnvironment(scene, pal) {
  scene.fog = new THREE.FogExp2(pal.fog, pal.fogDensity);
  scene.background = new THREE.Color(pal.fog);

  const hemi = new THREE.HemisphereLight(pal.hemiSky, pal.hemiGround, pal.hemiIntensity);
  scene.add(hemi);

  const sunDir = new THREE.Vector3(...pal.sunDir).normalize();
  const sun = new THREE.DirectionalLight(pal.sun, pal.sunIntensity);
  sun.castShadow = true;
  const sm = TOUCH ? 1024 : 2048; // phones: a quarter of the shadow texels
  sun.shadow.mapSize.set(sm, sm);
  const sc = sun.shadow.camera;
  sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 340;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1000, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color(pal.skyTop) },
        mid: { value: new THREE.Color(pal.skyMid) },
        horizon: { value: new THREE.Color(pal.horizon) },
        bottom: { value: new THREE.Color(pal.skyBottom) },
        sunColor: { value: new THREE.Color(pal.sun) },
        sunDir: { value: sunDir },
        sunGlow: { value: 0.55 },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
    }),
  );
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  return {
    sun, hemi, sky,
    update(target, camera) {
      sun.position.set(target.x + sunDir.x * 160, target.y + sunDir.y * 160, target.z + sunDir.z * 160);
      sun.target.position.set(target.x, target.y, target.z);
      sky.position.copy(camera.position);
    },
  };
}
