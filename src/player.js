// player.js: rider state, physics (ground + air), tricks, landing judgement and the primitive model.
import * as THREE from 'three';
import { TUNING } from './config.js';
import { heightAt, gradientAt, iceAt, hazardAt, slotDepthAt, funPathX } from './terrain.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const wrapPi = (a) => a - TAU * Math.round(a / TAU);
const halfTurnResidual = (a) => a - Math.PI * Math.round(a / Math.PI);
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _q1 = new THREE.Quaternion();

export function newPlayerState(x, z) {
  return {
    x, y: heightAt(x, z), z, vy: 0, startZ: z,
    speed: TUNING.startSpeed, heading: 0, yawRate: 0,
    grounded: true, airTime: 0, jumped: false,
    charging: false, charge: 0, flipArmed: false,
    flip: 0, flipVel: 0, spin: 0, spinVel: 0, stance: 0,
    tucking: false, braking: false,
    boostTime: 0,       // seconds of raised top speed left after a clean trick
    stallTimer: 0,      // seconds spent grounded below TUNING.stallSpeed
    crashed: false, crashKind: '', crashTime: 0,
    dhds: 0, latSlope: 0,
    grabbing: false, grabName: '', grabTime: 0, // board grab (held key in the air)
  };
}

const matCache = new Map();
function mat(color) {
  if (!matCache.has(color)) matCache.set(color, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  return matCache.get(color);
}
// m: a hex colour, a material, or an array of materials (per box face)
function part(geo, m, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geo, typeof m === 'number' ? mat(m) : m);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

// ---------- canvas textures, painted pixel by pixel at startup (no image files) ----------
const fract = (x) => x - Math.floor(x);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function pixTex(w, h, fn, srgb = true, rx = 1, ry = 1) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(w, h), d = img.data, c = [0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    fn((x + 0.5) / w, (y + 0.5) / h, c);
    const k = (y * w + x) * 4;
    d[k] = clamp(c[0], 0, 1) * 255; d[k + 1] = clamp(c[1], 0, 1) * 255; d[k + 2] = clamp(c[2], 0, 1) * 255; d[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}
// normal map from a height function h(u, v) (tiling), via central differences
function normalTex(w, h, hf, strength, rx = 1, ry = 1) {
  const e = 1 / w;
  return pixTex(w, h, (u, v, c) => {
    const dx = (hf(u - e, v) - hf(u + e, v)) * strength, dy = (hf(u, v - e) - hf(u, v + e)) * strength;
    const l = Math.hypot(dx, dy, 1);
    c[0] = dx / l * 0.5 + 0.5; c[1] = dy / l * 0.5 + 0.5; c[2] = 1 / l * 0.5 + 0.5;
  }, false, rx, ry);
}

function riderMaterials(p) {
  const col = (hex) => new THREE.Color(hex);
  // quilted puffer fabric: horizontal baffles with stitch lines between them
  const quilt = (u, v) => { const b = Math.abs(Math.sin(v * Math.PI * 4)); return Math.sqrt(b) * 0.9 + 0.1 * Math.sin(u * 60) * b; };
  const fabric = pixTex(64, 64, (u, v, c) => {
    const b = Math.abs(Math.sin(v * Math.PI * 4)), stitch = b < 0.12 && fract(u * 16) < 0.55 ? 0.78 : 1;
    const g = (0.84 + 0.16 * Math.sqrt(b)) * stitch; c[0] = c[1] = c[2] = g;
  });
  const fabricN = normalTex(64, 64, quilt, 2.2);
  // pants: soft twill
  const twill = pixTex(32, 32, (u, v, c) => { const g = 0.9 + 0.1 * Math.sin((u + v) * Math.PI * 16); c[0] = c[1] = c[2] = g; }, true, 2, 2);
  // knit: vertical ribs with a little stitch texture
  const rib = (u, v) => 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 18) + 0.15 * Math.sin(v * Math.PI * 2 * 10 + Math.sin(u * 113) * 2);
  const knit = pixTex(64, 32, (u, v, c) => { const g = 0.78 + 0.22 * rib(u, v) / 1.15; c[0] = c[1] = c[2] = g; });
  const knitN = normalTex(64, 32, rib, 1.6);
  // board top sheet: deep base, accent bands at nose/tail, a little mountain-and-sun graphic in the middle
  const cb = col(p.board), cs = col(p.boardStripe), cl = col(p.board).lerp(col(0xffffff), 0.35);
  const top = pixTex(32, 128, (u, v, c) => {
    let r = cb.r, g = cb.g, b = cb.b;
    const band = (v > 0.1 && v < 0.15) || (v > 0.85 && v < 0.9);
    const x = (u - 0.5) * 2, y = (v - 0.5) * 4;                              // graphic space
    const peak = 0.55 - Math.abs(x) * 1.2 - 0.25 * Math.max(0, 0.4 - Math.abs(x - 0.45)) * 3;
    const mount = Math.abs(y) < 1 && -y * 0.8 + 0.05 < peak;
    const sun = Math.hypot(x + 0.35, y + 0.55) < 0.22;
    if (mount) { r = cl.r; g = cl.g; b = cl.b; if (-y * 0.8 > peak - 0.12) { r = g = b = 0.95; } }
    if (sun || band) { r = cs.r; g = cs.g; b = cs.b; }
    const grain = 0.94 + 0.06 * Math.sin(v * 400 + Math.sin(u * 30) * 3);
    c[0] = r * grain; c[1] = g * grain; c[2] = b * grain;
  });
  // base: bright accent with diagonal stripes in the board colour (seen in flips)
  const base = pixTex(32, 128, (u, v, c) => {
    const stripe = fract((u * 0.3 + v) * 6) < 0.32;
    const k = stripe ? cb : cs; c[0] = k.r; c[1] = k.g; c[2] = k.b;
  });
  return {
    jacket: new THREE.MeshLambertMaterial({ color: p.jacket, map: fabric, normalMap: fabricN, normalScale: new THREE.Vector2(0.9, 0.9), flatShading: true }),
    pants: new THREE.MeshLambertMaterial({ color: p.pants, map: twill, flatShading: true }),
    beanie: new THREE.MeshLambertMaterial({ color: p.beanie, map: knit, normalMap: knitN, normalScale: new THREE.Vector2(0.8, 0.8), flatShading: true }),
    boardTop: new THREE.MeshLambertMaterial({ map: top }),
    boardBase: new THREE.MeshLambertMaterial({ map: base }),
    edge: mat(0x262a3d),
    lens: new THREE.MeshLambertMaterial({ color: 0xffb37a, emissive: 0x7a3550, emissiveIntensity: 0.55, side: THREE.DoubleSide }),
  };
}

export class Player {
  constructor(scene, pal) {
    this.s = newPlayerState(0, 0);
    this.v = { pitch: 0, roll: 0, lean: 0, crouch: 0, fall: 0, skid: 0, grab: 0, drag: 0 };
    this.pose = { fx: -0.9, fy: 0, fz: 0.25, fe: 0.45, bx: 0.9, by: 0, bz: 0.25, be: 0.45, tz: 0, ty: 0 };
    this.anim = { popT: 9, landT: 9, landK: 0, celebT: 9 };
    this.dragAcc = 0;
    this.build(pal);
    scene.add(this.root);
  }

  reset(x, z) {
    this.restoreRagdoll();
    Object.assign(this.s, newPlayerState(x, z));
    Object.assign(this.v, { pitch: 0, roll: 0, lean: 0, crouch: 0, fall: 0, skid: 0, grab: 0, drag: 0 });
    Object.assign(this.anim, { popT: 9, landT: 9, landK: 0, celebT: 9 });
  }

  // root(pos) > yaw(heading) > slope(pitch/roll) > lean > flip(pivot at hips) > stance(spin) > model
  build(p) {
    this.root = new THREE.Group();
    this.yawG = new THREE.Group();
    this.slopeG = new THREE.Group();
    this.leanG = new THREE.Group();
    this.flipG = new THREE.Group();
    this.stanceG = new THREE.Group();
    this.root.add(this.yawG);
    this.yawG.add(this.slopeG);
    this.slopeG.add(this.leanG);
    this.leanG.add(this.flipG);
    this.flipG.add(this.stanceG);
    this.flipG.position.y = 0.85;
    this.stanceG.position.y = -0.85;
    const S = this.stanceG;
    const M = riderMaterials(p);
    const dark = 0x262a3d, bootCol = 0x3b3654;

    // board (long axis = +z = travel direction): textured top sheet + base, tipped nose/tail, bindings
    const deckMats = [M.edge, M.edge, M.boardTop, M.boardBase, M.edge, M.edge];
    const tipMats = [M.edge, M.edge, mat(p.board), M.boardBase, M.edge, M.edge];
    const deck = part(new THREE.BoxGeometry(0.36, 0.05, 1.42), deckMats, 0, 0.06, 0);
    const nose = part(new THREE.BoxGeometry(0.36, 0.05, 0.26), tipMats, 0, 0.095, 0.82);
    nose.rotation.x = -0.35;
    const tail = part(new THREE.BoxGeometry(0.36, 0.05, 0.26), tipMats, 0, 0.095, -0.82);
    tail.rotation.x = 0.35;
    S.add(deck, nose, tail);
    this.boardParts = [deck, nose, tail];
    for (const z of [0.22, -0.22]) { // bindings: baseplate, highback, toe + ankle straps
      const bits = [
        part(new THREE.BoxGeometry(0.3, 0.03, 0.24), dark, 0, 0.1, z),
        part(new THREE.BoxGeometry(0.04, 0.24, 0.22), dark, -0.16, 0.21, z),
        part(new THREE.BoxGeometry(0.3, 0.05, 0.07), p.boardStripe, 0.04, 0.2, z + 0.08),
        part(new THREE.BoxGeometry(0.27, 0.06, 0.08), p.boardStripe, -0.03, 0.26, z - 0.03),
      ];
      bits[1].rotation.z = 0.18;
      S.add(...bits);
      this.boardParts.push(...bits);
    }

    // boots (stay level on the board) and jointed legs: ankle > shin > knee > thigh.
    // Crouching = bending the knees (shin forward, thigh back), not squashing.
    this.legs = [];
    this.knees = [];
    for (const [i, z] of [[0, 0.22], [1, -0.22]]) {
      S.add(part(new THREE.BoxGeometry(0.25, 0.15, 0.27), bootCol, 0.01, 0.18, z),
        part(new THREE.BoxGeometry(0.27, 0.04, 0.29), 0x1c1a28, 0.01, 0.105, z),
        part(new THREE.BoxGeometry(0.08, 0.06, 0.24), 0x524b70, 0.1, 0.2, z));
      const ankle = new THREE.Group();
      ankle.position.set(0, 0.2, z);
      ankle.rotation.x = i === 0 ? -0.12 : 0.12;
      ankle.add(part(new THREE.CylinderGeometry(0.105, 0.128, 0.34, 7).translate(0, 0.15, 0), M.pants));
      ankle.add(part(new THREE.CylinderGeometry(0.138, 0.142, 0.07, 7), M.pants, 0, 0.035, 0)); // baggy cuff over the boot
      const knee = new THREE.Group();
      knee.position.y = 0.31;
      knee.add(part(new THREE.CylinderGeometry(0.128, 0.11, 0.35, 7).translate(0, 0.155, 0), M.pants));
      knee.add(part(new THREE.IcosahedronGeometry(0.11, 0), M.pants)); // knee
      ankle.add(knee);
      S.add(ankle);
      this.legs.push(ankle);
      this.knees.push(knee);
    }

    // upper body pivots at the hips (so torso lean/twist bends at the waist). Rider stands sideways:
    // chest faces +x, head turned to look downhill (+z).
    const HIP = 0.84;
    this.hipY = HIP;
    this.upper = new THREE.Group();
    this.upper.position.y = HIP;
    S.add(this.upper);
    const U = this.upper, y = (v) => v - HIP;
    U.add(part(new THREE.BoxGeometry(0.3, 0.2, 0.52), M.pants, 0, y(0.85), 0));             // hips
    U.add(part(new THREE.BoxGeometry(0.32, 0.05, 0.54), dark, 0, y(0.95), 0));              // belt line
    const torso = part(new THREE.CapsuleGeometry(0.2, 0.3, 3, 8), M.jacket, 0, y(1.13), 0);  // puffy jacket
    torso.scale.set(0.84, 0.86, 1.14);
    U.add(torso);
    U.add(part(new THREE.BoxGeometry(0.012, 0.46, 0.03), 0xd4d6dc, 0.172, y(1.12), 0));     // zip: light grey so it reads on the red jacket
    U.add(part(new THREE.BoxGeometry(0.012, 0.035, 0.38), dark, 0.17, y(1.26), 0));          // chest strap
    U.add(part(new THREE.CylinderGeometry(0.14, 0.175, 0.1, 9), M.jacket, 0, y(1.44), 0));   // collar
    const hood = part(new THREE.SphereGeometry(0.17, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55), M.jacket, -0.13, y(1.47), 0);
    hood.rotation.z = 1.25; hood.scale.set(0.8, 0.85, 1.15);
    U.add(hood);
    U.add(part(new THREE.BoxGeometry(0.13, 0.34, 0.3), 0x3d4a74, -0.25, y(1.13), 0));        // backpack
    U.add(part(new THREE.BoxGeometry(0.14, 0.08, 0.31), 0x52618f, -0.25, y(1.3), 0));        // its flap
    U.add(part(new THREE.CylinderGeometry(0.15, 0.185, 0.1, 9), p.scarf, 0, y(1.41), 0));    // scarf wrap

    // arms: shoulder > upper arm > elbow > forearm > mitten
    const arm = (z) => {
      const sh = new THREE.Group();
      sh.position.set(0, y(1.33), z);
      sh.add(part(new THREE.IcosahedronGeometry(0.095, 0), M.jacket));
      sh.add(part(new THREE.CylinderGeometry(0.078, 0.066, 0.3, 6).translate(0, -0.15, 0), M.jacket));
      const el = new THREE.Group();
      el.position.y = -0.29;
      el.add(part(new THREE.CylinderGeometry(0.066, 0.06, 0.26, 6).translate(0, -0.13, 0), M.jacket));
      el.add(part(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 6), dark, 0, -0.245, 0));
      const mit = part(new THREE.SphereGeometry(0.075, 7, 5), M.beanie, 0, -0.32, 0);
      mit.scale.set(0.9, 1.2, 1);
      el.add(mit, part(new THREE.SphereGeometry(0.032, 5, 4), M.beanie, 0.055, -0.29, 0)); // thumb
      sh.add(el);
      U.add(sh);
      return { sh, el, mit };
    };
    const af = arm(0.27), ab = arm(-0.27);
    this.armF = af.sh; this.armB = ab.sh;
    this.elbows = [af.el, ab.el];
    this.mittens = [af.mit, ab.mit];

    // head: face, nose, curved goggles with strap, knit beanie with brim and pom
    this.headG = new THREE.Group();
    this.headG.position.y = y(1.5);
    U.add(this.headG);
    const H = this.headG;
    H.add(part(new THREE.IcosahedronGeometry(0.165, 1), p.skin, 0, 0.09, 0));
    const nosePart = part(new THREE.ConeGeometry(0.026, 0.07, 5), p.skin, 0, 0.06, 0.17);
    nosePart.rotation.x = Math.PI / 2;
    H.add(nosePart);
    H.add(part(new THREE.CylinderGeometry(0.184, 0.184, 0.115, 12, 1, true, -1.0, 2.0), p.goggles, 0, 0.115, 0)); // frame
    H.add(part(new THREE.CylinderGeometry(0.19, 0.19, 0.085, 12, 1, true, -0.85, 1.7), M.lens, 0, 0.115, 0));     // lens
    const strap = part(new THREE.TorusGeometry(0.173, 0.016, 4, 16), p.scarf, 0, 0.115, 0);
    strap.rotation.x = Math.PI / 2;
    H.add(strap);
    const dome = part(new THREE.SphereGeometry(0.185, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), M.beanie, 0, 0.15, 0);
    dome.scale.y = 1.3;
    const brim = part(new THREE.CylinderGeometry(0.192, 0.192, 0.08, 12), M.beanie, 0, 0.165, 0);
    const pom = part(new THREE.IcosahedronGeometry(0.072, 1), p.boardStripe, 0, 0.42, 0); // red pom on the black beanie
    H.add(dome, brim, pom);
    this.hatParts = [dome, brim, pom];

    this.scarfTail = new THREE.Group();
    this.scarfTail.rotation.order = 'YXZ';
    this.scarfTail.position.set(0, y(1.43), -0.12);
    this.scarfTail.add(part(new THREE.BoxGeometry(0.09, 0.03, 0.62).translate(0, 0, -0.31), p.scarf),
      part(new THREE.BoxGeometry(0.1, 0.032, 0.08).translate(0, 0, -0.66), p.boardStripe)); // fringe
    U.add(this.scarfTail);

    // everything the animation poses; the ragdoll saves and restores these too
    this.joints = [this.armF, this.armB, ...this.elbows, ...this.legs, ...this.knees, this.headG, this.upper];
  }

  // ---------------- physics ----------------
  step(dt, input, ev) {
    const s = this.s, T = TUNING;
    if (s.crashed) return this.stepCrashed(dt);

    const steer = (input.left ? 1 : 0) - (input.right ? 1 : 0); // +heading turns toward +x (screen left)
    const g = gradientAt(s.x, s.z);
    const sinH = Math.sin(s.heading), cosH = Math.cos(s.heading);
    s.dhds = g.x * sinH + g.z * cosH;      // slope along travel (negative = downhill)
    s.latSlope = g.x * cosH - g.z * sinH;  // slope across the board
    s.boostTime = Math.max(0, s.boostTime - dt);

    const onGround = s.grounded || (!s.jumped && s.airTime < T.coyoteTime);
    if (onGround) this.rideControls(dt, input, steer, g, ev);
    else this.airControls(dt, input, steer);

    // integrate
    s.x += Math.sin(s.heading) * s.speed * dt;
    s.z += Math.cos(s.heading) * s.speed * dt;
    if (s.grounded) {
      // a lip (gap edge, kicker back, ledge): the ground suddenly falls away under the nose. Keep the
      // launch angle you had instead of 'riding' straight down the cliff, so you sail off the edge.
      let d = s.dhds;
      if (s.lipD != null && d < s.lipD - 0.6) d = s.lipD;
      s.vy = d * s.speed;
      s.lipD = d;
    } else s.lipD = null;
    s.vy -= (T.gravity + (s.grounded ? T.groundStick : 0)) * dt;
    s.y += s.vy * dt;
    if (!s.grounded) s.airTime += dt;

    const ground = heightAt(s.x, s.z);
    if (s.y <= ground) {
      // came up short inside a crevasse and hit its far wall (only there: elsewhere a step up just lands you)
      if (!s.grounded && ground - s.y > 1.4 && slotDepthAt(s.x, s.z - Math.cos(s.heading) * 1.5) > 3) {
        s.x -= Math.sin(s.heading) * s.speed * dt; s.z -= Math.cos(s.heading) * s.speed * dt; // stay in the slot
        this.falling = true; this.crash(ev, 'Slammed into the ice wall', 0.2); this.falling = false;
        return;
      }
      s.y = ground;
      if (!s.grounded) { s.grounded = true; this.land(ev); }
    } else if (s.grounded) {
      this.takeoff(input, ev); // terrain fell away faster than gravity: catch air
    }
    // over an open crevasse: drop below the rim and you're gone (the ragdoll keeps falling into the dark)
    const sd = slotDepthAt(s.x, s.z);
    if (sd > 2 && !s.crashed && s.y < ground + sd - 1.6) {
      this.falling = true;
      this.crash(ev, 'Swallowed by a crevasse', 0.5);
      this.falling = false;
      return;
    }
    if (s.grounded && !s.crashed) {
      const hz = hazardAt(s.x, s.z);
      if (hz === 'Window shopping') { // the shop fronts are a soft wall: bump off them back into the street
        const px = funPathX(s.z), side = Math.sign(s.x - px) || 1;
        s.x = px + side * 9.7;
        s.heading = -side * Math.max(0.12, Math.abs(s.heading) * 0.4); // glance back toward the middle
        s.yawRate = 0;
        s.speed *= 0.96;
      } else if (hz) return this.crash(ev, hz, 0.5);
    }

    // stall check
    if (!s.crashed && s.grounded && s.speed < T.stallSpeed) {
      s.stallTimer += dt;
      if (s.stallTimer >= T.stallTime) this.crash(ev, 'Ran out of speed', 1, 'stall');
    } else {
      s.stallTimer = 0;
    }
  }

  topSpeed() {
    const s = this.s, T = TUNING;
    let cap = s.tucking ? T.tuckMaxSpeed : T.maxSpeed;
    if (T.trickRaisesTopSpeed && s.boostTime > 0) cap += T.trickTopSpeedBonus;
    return cap;
  }

  rideControls(dt, input, steer, g, ev) {
    const s = this.s, T = TUNING;
    const speedK = clamp(s.speed / T.maxSpeed, 0, 1.3);
    // ice: almost no friction (you keep your speed) but little grip (slow, slidey turns)
    const ice = iceAt(s.x, s.z);
    s.onIce = ice > 0.5;
    const grip = 1 - ice * (1 - T.iceGrip);
    s.yawRate = damp(s.yawRate, steer * T.turnRate * (1 - 0.3 * speedK) * grip, T.turnResponse * (1 - ice * 0.25), dt);
    const gm = Math.hypot(g.x, g.z);
    if (gm > 1e-4) s.heading += Math.sin(wrapPi(Math.atan2(-g.x, -g.z) - s.heading)) * T.fallLinePull * gm * dt;
    s.heading = clamp(s.heading + s.yawRate * dt, -T.maxHeading, T.maxHeading);

    s.tucking = input.tuck && !input.brake;
    s.braking = input.brake;
    let drag = T.drag * (s.tucking ? T.tuckDragMul : 1);
    if (T.trickRaisesTopSpeed && s.boostTime > 0) drag *= (T.maxSpeed / (T.maxSpeed + T.trickTopSpeedBonus)) ** 2;
    drag *= 1 - ice * 0.35;
    let a = -T.slopeGravity * s.dhds - T.friction * (1 - ice * (1 - T.iceFriction)) - drag * s.speed * s.speed;
    if (s.tucking) a += T.tuckAccel;
    a += ice * T.iceGlide; // sliding on ice: you pick up speed
    if (s.braking) a -= T.brakeDecel;
    s.speed += a * dt;
    s.speed -= Math.abs(s.yawRate) * T.turnBleed * (1 - ice) * s.speed * dt;
    const cap = this.topSpeed();
    if (s.speed > cap) s.speed = damp(s.speed, cap, 1.2, dt);
    s.speed = Math.max(0, s.speed);

    if (input.jump) { s.charging = true; s.charge = Math.min(T.chargeTime, s.charge + dt); }
    else if (s.charging) this.jump(ev);
  }

  airControls(dt, input, steer) {
    const s = this.s, T = TUNING;
    if (s.charging) { s.charging = false; s.charge = 0; } // coyote window ran out mid-charge
    if (!input.jump) s.flipArmed = true;                 // must release Space once before flipping
    const flipping = input.jump && s.flipArmed;
    s.flipVel = damp(s.flipVel, flipping ? T.flipRate : 0, flipping ? 10 : 6, dt);
    s.flip += s.flipVel * dt;
    if (!flipping) { const r = wrapPi(s.flip); if (Math.abs(r) < 0.6) s.flip -= r * Math.min(1, 3 * dt); }
    s.spinVel = damp(s.spinVel, steer * T.spinRate, steer ? 10 : 6, dt);
    s.spin += s.spinVel * dt;
    if (!steer) { const r = halfTurnResidual(s.spin); if (Math.abs(r) < 0.5) s.spin -= r * Math.min(1, 3 * dt); }
    s.yawRate = damp(s.yawRate, 0, 4, dt);
    s.speed = Math.max(0, s.speed - T.drag * 0.5 * s.speed * s.speed * dt);
    // grab: hold the grab key; which grab is latched from the other keys when you first reach
    s.grabbing = !!input.grab && s.airTime > 0.05;
    if (s.grabbing) {
      if (!s.grabName) s.grabName = input.tuck ? 'Nose' : input.brake ? 'Tail' : steer ? 'Mute' : 'Indy';
      s.grabTime += dt;
    }
    s.tucking = false;
    s.braking = false;
  }

  jump(ev) {
    const s = this.s, T = TUNING;
    const k = s.charge / T.chargeTime;
    s.vy = s.dhds * s.speed + T.jumpMin + (T.jumpMax - T.jumpMin) * k;
    s.grounded = false; s.jumped = true; s.airTime = 0;
    s.charging = false; s.charge = 0; s.flipArmed = true;
    s.flip = s.spin = s.flipVel = s.spinVel = 0;
    s.grabbing = false; s.grabName = ''; s.grabTime = 0;
    this.anim.popT = 0;
    ev.push({ type: 'jump', power: k });
  }

  takeoff(input, ev) {
    const s = this.s, T = TUNING;
    s.grounded = false; s.airTime = 0;
    s.flip = s.spin = s.flipVel = s.spinVel = 0;
    s.grabbing = false; s.grabName = ''; s.grabTime = 0;
    if (s.charging && s.charge > 0.08) { // holding a charge off a lip/crest = pop
      const k = s.charge / T.chargeTime;
      s.vy += (T.jumpMin + (T.jumpMax - T.jumpMin) * k) * T.lipPop;
      s.jumped = true;
      this.anim.popT = 0;
      ev.push({ type: 'jump', power: k });
    }
    s.charging = false; s.charge = 0;
    s.flipArmed = !input.jump;
  }

  land(ev) {
    const s = this.s, T = TUNING;
    const air = s.airTime;
    s.airTime = 0; s.jumped = false; s.flipArmed = false;
    const flipRes = Math.abs(wrapPi(s.flip)), spinRes = Math.abs(halfTurnResidual(s.spin));
    const flips = Math.round(Math.abs(s.flip) / TAU), halves = Math.round(Math.abs(s.spin) / Math.PI);
    let spinTurns = Math.round(s.spin / Math.PI);
    // a surprise hop mid-carve (too short to react to) never kills you: the board just carries on
    // in the direction it's pointing, like it would on the snow
    const forgive = air < T.forgiveAir && Math.abs(wrapPi(s.flip)) < 1.2;
    if (forgive && spinRes > T.spinTolerance) {
      const r = s.spin - spinTurns * Math.PI;
      s.heading = clamp(s.heading + r, -T.maxHeading, T.maxHeading);
      s.speed *= 0.92;
    }
    s.flip = s.spin = s.flipVel = s.spinVel = 0;
    if (!forgive && flipRes > T.flipTolerance) return this.crash(ev, 'Landed on your head');
    if (!forgive && spinRes > T.spinTolerance) return this.crash(ev, 'Caught an edge');
    s.stance = wrapPi(s.stance + spinTurns * Math.PI); // odd 180s = ride switch
    const grabName = s.grabName, grabTime = s.grabTime, lateGrab = s.grabbing;
    s.grabbing = false; s.grabName = ''; s.grabTime = 0;
    this.anim.landT = 0;
    this.anim.landK = clamp(air / 1.1, 0.2, 1);
    ev.push({ type: 'land', air });
    if (air < T.minTrickAir) return;

    const parts = [];
    let pts = 0;
    // a grab counts once held long enough; still holding it on touchdown = "Late" (half points)
    const grabbed = grabName && grabTime >= T.grabMinTime;
    if (grabbed) {
      parts.push(`${lateGrab ? 'Late ' : ''}${grabName} Grab`);
      pts += Math.round((T.grabPoints + grabTime * T.grabPointsPerSec) * (lateGrab ? 0.5 : 1));
    }
    if (flips) { parts.push(flips > 1 ? `Backflip ×${flips}` : 'Backflip'); pts += flips * T.flipPoints; }
    if (halves) { parts.push(`${halves * 180} Spin`); pts += halves * T.spin180Points; }
    if (flips && halves) pts = Math.round(pts * 1.5);
    if (grabbed && (flips || halves)) pts = Math.round(pts * 1.25); // grabbed rotations are style
    // plain air (off a drop, ledge or kicker) is a trick too: a clean landing pays out speed
    const pureAir = !flips && !halves && !grabbed && air >= T.airTrickTime;
    if (air > T.bigAirTime) { parts.push(pureAir && air > 2.2 ? 'Huge Drop' : 'Big Air'); pts += Math.round(air * (pureAir ? 90 : 50)); }
    else if (pureAir) { parts.push('Air'); pts += Math.round(air * 80); }
    if (flips || halves) {
      s.speed += T.landBoost * Math.min(3, 1 + 0.5 * (flips + halves * 0.5));
      if (T.trickRaisesTopSpeed) s.boostTime = T.trickTopSpeedSecs;
    } else if (grabbed && !lateGrab) {
      s.speed += T.landBoost * T.grabBoost;
      if (T.trickRaisesTopSpeed) s.boostTime = T.trickTopSpeedSecs * 0.6;
    } else if (pureAir) { // grows with hang time: ~0.4x a flip's boost for a hop, ~1.1x for a huge drop
      s.speed += T.landBoost * clamp(0.35 + (air - T.airTrickTime) * 0.55, 0.35, 1.1);
      if (T.trickRaisesTopSpeed) s.boostTime = Math.max(s.boostTime, T.trickTopSpeedSecs * clamp(air / 2, 0.3, 0.8));
    }
    if (flips + halves * 0.5 >= 2 || (flips && halves) || (grabbed && flips)) this.anim.celebT = 0; // big one: celebrate
    if (pts > 0) ev.push({ type: 'trick', text: parts.join(' + '), points: pts, flips, halves, air, grab: grabbed ? grabName : '', grabTime });
  }

  // kind: 'fall' (tumble) or 'stall' (coast to a stop, no fall)
  crash(ev, reason, speedKeep = 1, kind = 'fall') {
    const s = this.s;
    if (s.crashed) return;
    s.crashed = true; s.crashKind = kind; s.crashTime = 0;
    s.charging = false; s.tucking = false; s.braking = false;
    const pre = s.speed;
    s.speed *= speedKeep;
    ev.push({ type: 'crash', reason, kind });
    if (kind !== 'stall') this.startRagdoll(pre, this.overRock && pre > 9 ? 'over' : speedKeep < 0.5);
  }

  // ---------------- crash ragdoll ----------------
  // The rider splits into three tumbling pieces (body, board, beanie) with simple rigid-body
  // physics against the height field. Meshes are re-parented with world transforms kept, and put
  // back exactly on reset.
  startRagdoll(speed, hitObstacle) {
    const s = this.s, scene = this.root.parent;
    if (!scene || this.rag) return;
    this.root.updateMatrixWorld(true);
    const fx = Math.sin(s.heading), fz = Math.cos(s.heading), rx = Math.cos(s.heading), rz = -Math.sin(s.heading);
    const rnd = (a) => (Math.random() * 2 - 1) * a;
    const saved = [], pieces = [];
    const keep = (m) => saved.push({ m, parent: m.parent, p: m.position.clone(), q: m.quaternion.clone(), sc: m.scale.clone() });
    // limbs get flailed, so remember their pose too
    for (const m of this.joints) saved.push({ m, parent: null, p: m.position.clone(), q: m.quaternion.clone(), sc: m.scale.clone() });
    const piece = (meshes, com, pts, v, w, o) => {
      const g = new THREE.Group();
      this.stanceG.localToWorld(g.position.copy(com));
      this.stanceG.getWorldQuaternion(g.quaternion);
      scene.add(g);
      g.updateMatrixWorld(true);
      for (const m of meshes) { keep(m); g.attach(m); }
      const p = { g, v, w, pts, rest: o.rest, fric: o.fric, roll: o.roll || 0, landed: 0 };
      pieces.push(p);
      return p;
    };
    // trees knock you back; bad landings throw you on; clipping a rock at speed catapults you over it
    const over = hitObstacle === 'over';
    if (over) hitObstacle = false;
    const fwd = over ? 0.75 : hitObstacle ? -0.12 : 0.8;
    // (vy can be huge after a frame glued to a crevasse wall: keep the fall believable)
    const base = new THREE.Vector3(fx * speed, this.falling ? Math.max(-12, Math.min(0, s.vy)) : Math.max(0, Math.min(8, s.vy)), fz * speed);
    const V = (k, up, side) => new THREE.Vector3(base.x * k + rx * side, base.y * 0.5 + up, base.z * k + rz * side);
    const P = (...a) => a.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    // the beanie pops off first, then the board, then the rider is whatever is left
    piece(this.hatParts, new THREE.Vector3(0, 1.85, 0), P([0, -0.1, 0], [0, 0.12, 0]),
      V(hitObstacle ? 0.05 : 0.6, 7 + Math.random() * 2, rnd(2.5)), new THREE.Vector3(rnd(9), rnd(9), rnd(9)), { rest: 0.4, fric: 2.5 });
    piece(this.boardParts, new THREE.Vector3(0, 0.07, 0), P([0, 0, 0.9], [0, 0, -0.9], [0.18, 0, 0], [-0.18, 0, 0]),
      V(over ? 0.15 : hitObstacle ? 0.3 : 1.0, (over ? 3 : 5) + Math.random() * 3 + speed * 0.06, rnd(4)), new THREE.Vector3(rnd(14), rnd(16), rnd(14)), { rest: 0.35, fric: 0.9 });
    const bodyMeshes = this.stanceG.children.filter((m) => !this.boardParts.includes(m));
    const body = piece(bodyMeshes, new THREE.Vector3(0, 0.9, 0),
      P([0, -0.82, 0.22], [0, -0.82, -0.22], [0, 1.0, 0], [0.2, 0.3, 0], [-0.2, 0.3, 0], [0, -0.1, 0.35], [0, -0.1, -0.35]),
      V(fwd, over ? 4.5 + speed * 0.18 : 3.5 + speed * 0.12, rnd(1.5)),
      new THREE.Vector3(rx, 0, rz).multiplyScalar((hitObstacle ? -1 : 1) * (over ? 7 + speed * 0.3 : 4 + speed * 0.22)).add(new THREE.Vector3(rnd(1.5), rnd(2), rnd(1.5))),
      { rest: 0.22, fric: 2.6, roll: 0.55 });
    this.rag = { pieces, saved, body, t: 0 };
    // where the board met the snow, and which way it was pointing (for the crash mark)
    const bp = pieces[1].g, bax = new THREE.Vector3(0, 0, 1).applyQuaternion(bp.quaternion);
    this.rag.boardHit = { x: bp.position.x, z: bp.position.z, yaw: Math.atan2(bax.x, bax.z), heading: s.heading };
    this.startFlop();
  }

  focusPoint(out) {
    return this.rag ? out.copy(this.rag.body.g.position) : out.set(this.s.x, this.s.y + 1, this.s.z);
  }

  // Ragdoll limbs: every joint is a loose, under-damped spring around a limp pose. The tumbling body's
  // spin changes and every impact kick them, so arms and legs whip around and wobble as it settles.
  startFlop() {
    const R = () => Math.random() * 2 - 1, V = (x, y, z) => new THREE.Vector3(x, y, z);
    this.flop = this.joints.map((j) => {
      const r = j.rotation, tgt = V(r.x, r.y, r.z);
      let mask = V(1, 1, 1), lim = 1.4, w = 0.7;
      if (j === this.armF) { tgt.set(-1.0, 0.3, 1.1); lim = 2.6; w = 1.2; }
      else if (j === this.armB) { tgt.set(1.0, -0.3, -1.1); lim = 2.6; w = 1.2; }
      else if (this.elbows.includes(j)) { mask = V(0, 0, 1); lim = 1.3; w = 1.1; }
      else if (this.knees.includes(j)) { mask = V(0, 0, 1); lim = 0.9; w = 0.8; }
      else if (this.legs.includes(j)) { mask = V(1, 0, 1); lim = 1.0; w = 0.7; }
      else if (j === this.headG) { tgt.set(0.3, 0, 0.2); mask = V(1, 0.5, 1); lim = 0.9; w = 1.0; }
      else if (j === this.upper) { tgt.set(0.35, 0, 0); mask = V(1, 0.3, 1); lim = 0.8; w = 0.6; }
      const v = V(R() * 9, R() * 5, R() * 9).multiply(mask).multiplyScalar(w);
      return { j, a: V(r.x, r.y, r.z), v, tgt, mask, lim, w };
    });
    this.flopW = this.rag.body.w.clone();
  }

  flopKick(k) {
    for (const f of this.flop || []) f.v.add(_v2.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiply(f.mask).multiplyScalar(12 * k * f.w));
  }

  stepFlop(dt) {
    if (!this.flop) return;
    const body = this.rag.body, dw = _v2.copy(body.w).sub(this.flopW);
    this.flopW.copy(body.w);
    const spd = body.v.length(), K = 26, C = 2.4; // low damping = floppy
    for (const f of this.flop) {
      for (const ax of ['x', 'y', 'z']) {
        if (!f.mask[ax]) continue;
        let acc = -K * (f.a[ax] - f.tgt[ax]) - C * f.v[ax];
        acc += (Math.random() * 2 - 1) * Math.min(spd, 14) * 5 * f.w;   // flapping in the tumble
        f.v[ax] += acc * dt - dw[ax] * 0.9 * f.w * f.mask[ax];          // limbs lag the body's spin
        f.a[ax] += f.v[ax] * dt;
        const off = f.a[ax] - f.tgt[ax];
        if (Math.abs(off) > f.lim) { f.a[ax] = f.tgt[ax] + Math.sign(off) * f.lim; f.v[ax] *= -0.35; }
      }
      f.j.rotation.set(f.a.x, f.a.y, f.a.z);
    }
  }

  stepRagdoll(dt) {
    const rag = this.rag, G = TUNING.gravity;
    rag.t += dt;
    const wp = _v1, q = _q1, up = _up;
    for (const p of rag.pieces) {
      const { g, v, w } = p;
      v.y -= G * dt;
      g.position.addScaledVector(v, dt);
      const wl = w.length();
      if (wl > 1e-3) { q.setFromAxisAngle(_v2.copy(w).divideScalar(wl), wl * dt); g.quaternion.premultiply(q); }
      g.updateMatrixWorld(true);
      // deepest contact point against the snow
      let pen = 0;
      for (const pt of p.pts) {
        wp.copy(pt).applyMatrix4(g.matrixWorld);
        pen = Math.max(pen, heightAt(wp.x, wp.z) - wp.y);
      }
      if (pen <= 0) continue;
      // a wall (crevasse side), not a floor: the ground jumped up because we moved sideways into it.
      // Bounce off and keep falling instead of popping up onto the far rim.
      const px = g.position.x - v.x * dt, pz = g.position.z - v.z * dt;
      if (heightAt(g.position.x, g.position.z) - heightAt(px, pz) > 1.2 && pen > 0.4) {
        g.position.x = px; g.position.z = pz;
        v.x *= -0.25; v.z *= -0.25;
        continue;
      }
      g.position.y += pen;
      const impact = -v.y;
      if (v.y < 0) v.y = impact > 2 ? Math.min(7, impact * p.rest) : 0;
      if (impact > 2) { v.x *= 0.7; v.z *= 0.7; } // snow soaks up each thump
      if (impact > 3 && this.onImpact) this.onImpact(g.position, Math.min(1, impact / 12));
      if (p === rag.body && impact > 1.5) this.flopKick(Math.min(1.4, impact / 8));
      // slide down the fall line, scrub speed in the snow
      const gr = gradientAt(g.position.x, g.position.z);
      v.x -= gr.x * G * 0.75 * dt;
      v.z -= gr.z * G * 0.75 * dt;
      const f = Math.exp(-p.fric * dt);
      v.x *= f; v.z *= f;
      w.multiplyScalar(Math.exp(-2.2 * dt));
      // tumble: spin toward rolling along the direction of travel
      if (p.roll) {
        _v2.set(v.z, 0, -v.x).multiplyScalar(1 / p.roll); // up x v / r
        w.lerp(_v2, Math.min(1, 3 * dt));
      }
    }
  }

  restoreRagdoll() {
    const rag = this.rag;
    if (!rag) return;
    for (let i = rag.saved.length - 1; i >= 0; i--) {
      const { m, parent, p, q, sc } = rag.saved[i];
      if (parent) parent.add(m);
      m.position.copy(p); m.quaternion.copy(q); m.scale.copy(sc);
    }
    for (const pc of rag.pieces) pc.g.removeFromParent();
    this.rag = null;
  }

  stepCrashed(dt) {
    const s = this.s;
    s.crashTime += dt;
    if (this.rag) this.stepRagdoll(dt);
    s.speed = damp(s.speed, 0, s.crashKind === 'stall' ? 1.5 : 2.2, dt);
    s.flip = damp(s.flip, Math.round(s.flip / TAU) * TAU, 5, dt);
    s.spin = damp(s.spin, Math.round(s.spin / Math.PI) * Math.PI, 5, dt);
    s.yawRate = 0;
    s.x += Math.sin(s.heading) * s.speed * dt;
    s.z += Math.cos(s.heading) * s.speed * dt;
    s.vy -= TUNING.gravity * dt;
    s.y += s.vy * dt;
    const ground = heightAt(s.x, s.z);
    if (s.y < ground) { s.y = ground; s.vy = 0; s.grounded = true; }
  }

  // ---------------- visuals ----------------
  // Under-damped spring (w = stiffness in rad/s, z = damping ratio < 1 overshoots a little, then settles).
  // Gives poses momentum: they swing past the target and come back instead of easing in.
  spring(key, target, w, z, dt) {
    const sp = this.spr || (this.spr = {});
    const st = sp[key] || (sp[key] = { x: target, v: 0 });
    const h = Math.min(dt, 1 / 30);
    st.v += (w * w * (target - st.x) - 2 * z * w * st.v) * h;
    st.x += st.v * h;
    return st.x;
  }

  updateVisual(dt, t) {
    const s = this.s, v = this.v, T = TUNING;
    if (this.rag) { this.stepFlop(Math.min(dt, 1 / 30)); return; } // floppy limbs while tumbling
    this.root.position.set(s.x, s.y, s.z);
    this.yawG.rotation.y = s.heading;

    // align to slope on the ground, to the trajectory in the air
    const onSnow = s.grounded || s.crashed;
    const tp = onSnow ? -Math.atan(s.dhds) : -Math.atan(s.vy / Math.max(4, s.speed)) * 0.6;
    const tr = onSnow ? Math.atan(s.latSlope) : 0;
    v.pitch = damp(v.pitch, tp, 6, dt);
    v.roll = damp(v.roll, tr, 5, dt);
    this.slopeG.rotation.set(v.pitch, 0, v.roll);

    // lean into turns (+yawRate turns toward +x, so lean top toward +x = negative z rotation)
    // a real carve leans the centre of mass inside the turn by atan(lateral accel / g), lateral accel = v * yawRate
    const leanT = s.crashed || !s.grounded ? 0 : clamp(-Math.atan((s.speed * s.yawRate) / 9.8) * 0.7, -0.7, 0.7);
    v.lean = this.spring('lean', leanT, 8.5, 0.62, dt); // ~10% swing-through when you flip edges
    // wobble as speed fades toward a stall
    const stallK = s.crashed || !s.grounded ? 0 : clamp(1 - (s.speed - T.stallSpeed) / (T.stallSpeed * 1.5), 0, 1);
    const wobble = Math.sin(t * 9) * 0.12 * stallK + Math.sin(t * 5.3) * 0.05 * stallK;
    v.fall = damp(v.fall, s.crashed && s.crashKind === 'fall' ? 1 : 0, 5, dt);
    this.leanG.rotation.z = v.lean + wobble + v.fall * 1.4;

    this.flipG.rotation.x = -s.flip; // backflip: nose comes up and over
    v.skid = damp(v.skid, s.braking && s.grounded ? 0.7 : 0, 8, dt);
    this.stanceG.rotation.y = s.stance + s.spin + v.skid;

    // ---- procedural animation: pick a target pose, then ease every joint toward it ----
    const A = this.anim, P = this.pose;
    A.popT += dt; A.landT += dt; A.celebT += dt;
    const air = !s.grounded && !s.crashed, ground = s.grounded && !s.crashed;
    const carve = clamp(Math.abs(s.yawRate) / T.turnRate, 0, 1);
    const spinK = air ? clamp(Math.abs(s.spinVel) / 2.5, 0, 1) : 0;
    const wrap = air ? clamp(Math.abs(s.spinVel) / T.spinRate, 0, 1) : 0;   // arms pull in as spin speeds up
    const flipK = air ? clamp(Math.abs(s.flipVel) / 3, 0, 1) : 0;
    const pop = air && A.popT < 0.16;                                        // explosive extension off the jump
    const squash = A.landK * Math.max(0, 1 - A.landT / 0.32);               // landing squash and recover
    const celeb = ground && A.celebT < 1.3 ? Math.min(1, A.celebT * 8) * Math.min(1, (1.3 - A.celebT) * 3) : 0;
    const cruise = ground && !s.charging && !s.tucking && !s.braking ? 1 - carve : 0;
    v.grab = damp(v.grab, air && s.grabbing ? 1 : 0, 14, dt);
    v.drag = damp(v.drag, ground && carve > 0.6 && s.speed > 10 ? (carve - 0.6) / 0.4 : 0, 8, dt);

    // crouch (0 = standing tall, ~1 = deep): charging > tucking > air > idle bounce
    let crouchT;
    if (s.charging) crouchT = 0.45 + 0.95 * (s.charge / T.chargeTime);       // anticipation: sinks low as the charge builds
    else if (s.tucking) crouchT = 1.1;                                       // low, compact speed tuck
    else if (air) crouchT = pop ? -0.05 : 0.3 + flipK * 0.65 + v.grab * 0.5;  // knees up in flips/grabs
    else if (s.crashed && s.crashKind === 'stall') crouchT = 0.4;
    else crouchT = 0.12 + Math.sin(t * 2.4) * 0.05 * cruise + carve * 0.25;
    const deep = ground && (s.charging || s.tucking);                         // tuck/charge may bend further
    crouchT = Math.min(deep ? 1.45 : 1.15, crouchT + squash * 0.75 + v.drag * 0.35);
    // landing: knees absorb the hit in proportion to how fast you came down, then rebound
    if (this.wasAir && ground) {
      const imp = clamp(-(this.lastVy || 0) / 9, 0, 1.6);
      this.spring('crouch', crouchT, 13, 0.5, 0); this.spr.crouch.v += imp * 7;
      this.spring('p_tz', P.tz, 13, 0.55, 0); this.spr.p_tz.v -= imp * 2.2;
    }
    this.wasAir = air; if (air) this.lastVy = s.vy;
    if (pop) { v.crouch = damp(v.crouch, crouchT, 35, dt); this.spring('crouch', v.crouch, 13, 0.5, 0); this.spr.crouch.x = v.crouch; this.spr.crouch.v = 0; }
    else v.crouch = this.spring('crouch', crouchT, 13, 0.5, dt);
    const cc = clamp(v.crouch, 0, 1.45);
    this.ccK = cc;

    // arm/torso target pose: fx/fz/fe = front shoulder swing, shoulder lift, elbow bend; b* = back arm
    const tg = { fx: -0.9 - 0.4 * cc, fy: 0, fz: 0.25, fe: 0.45, bx: 0.9 + 0.25 * cc, by: 0, bz: 0.25, be: 0.45, tz: -0.1 * cc, ty: 0 };
    const mix = (o, k) => { if (k <= 0) return; for (const key in o) tg[key] += (o[key] - tg[key]) * Math.min(1, k); };
    // tuck / charge: chicken wings. Mittens on the hips, elbows flared out diagonally so they read from the
    // chase cam; tuck folds the chest well forward, a charge leans in more as it builds
    const wingT = deep ? 1 : 0;
    this.wingK = damp(this.wingK || 0, wingT, 12, dt);
    if (wingT) mix({ fx: -2.5, fy: 0.8, fz: 1.4, fe: 2.0, bx: -0.2, by: -0.8, bz: -1.35, be: 2.2,
      tz: s.charging ? -0.14 - 0.12 * (s.charge / T.chargeTime) : -0.3, ty: 0 }, 1);
    if (air) {
      mix({ fx: -1.15, fz: 0.4, fe: 0.5, bx: 1.15, bz: 0.4, be: 0.5, tz: -0.12, ty: 0 }, 1);
      if (pop) mix({ fx: -2.2, fz: 0.5, fe: 0.3, bx: 2.2, bz: 0.5, be: 0.3, tz: 0.05, ty: 0 }, 1); // arms fling up
      // spins: arms thrown wide, wrapping in tight as it speeds up
      const w0 = { fx: -1.55, fz: 0.05, fe: 0.15, bx: 1.55, bz: 0.05, be: 0.15 }, w1 = { fx: 0.35, fz: 1.35, fe: 1.85, bx: -0.35, bz: 1.35, be: 1.85 };
      const sp = {}; for (const k in w0) sp[k] = w0[k] + (w1[k] - w0[k]) * wrap;
      mix({ ...sp, tz: -0.15, ty: s.spinVel * 0.05 }, spinK);
      mix({ fx: -0.2, fz: 0.95, fe: 0.7, bx: 0.2, bz: 0.95, be: 0.7, tz: -0.55, ty: 0 }, flipK); // hug the knees
      const G = {
        Indy: { fx: -1.6, fz: -0.2, fe: 0.2, bx: -0.15, bz: 1.15, be: 0.3, tz: -0.35, ty: 0 },  // back hand, toe edge
        Mute: { fx: 0.2, fz: 1.15, fe: 0.3, bx: 1.55, bz: -0.3, be: 0.2, tz: -0.35, ty: 0 },    // front hand, toe edge
        Nose: { fx: -0.85, fz: 0.75, fe: 0.1, bx: 2.3, bz: 0.3, be: 0.4, tz: -0.45, ty: 0.15 }, // front hand to the nose
        Tail: { fx: -2.3, fz: 0.3, fe: 0.4, bx: 0.85, bz: 0.75, be: 0.1, tz: -0.45, ty: -0.15 }, // back hand to the tail
      }[s.grabName || 'Indy'];
      mix(G, v.grab);
    }
    if (ground) {
      tg.tz += Math.sin(t * 1.3) * 0.03 * cruise;                                       // idle sway
      mix({ fx: -2.75, fy: 0, fz: 0.2, fe: 1.1 + 0.6 * Math.sin(t * 15), bx: 2.75, by: 0, bz: 0.2, be: 0.4, tz: 0.08, ty: 0 }, celeb); // fist pump
      tg.fx -= 0.5 * squash; tg.bx += 0.5 * squash; tg.fz -= 0.3 * squash; tg.bz -= 0.3 * squash;
      // hard carve: trailing hand reaches down and drags in the snow on the side you lean to
      // carving: upper body stays more upright than the legs (angulation), arms counterbalance (front arm
      // reaches low to the inside, back arm rises to the outside), shoulders lead into the turn
      const leanS = v.lean * Math.cos(s.stance + v.skid);   // lean in the stance frame: < 0 = toward the toes
      tg.tz -= leanS * 0.4;
      tg.fz -= leanS * 0.8; tg.fe += Math.abs(leanS) * 0.3;
      tg.bz += leanS * 0.6;
      tg.ty += s.yawRate * 0.16 * Math.cos(s.stance + v.skid);
      const side = v.lean < 0 ? 1 : -1;
      mix({ fx: tg.fx - 0.3, fy: tg.fy, fz: tg.fz, fe: tg.fe, bx: 0.55, by: 0, bz: side > 0 ? 1.35 : -1.25, be: 0.1, tz: tg.tz - 0.2 * side, ty: tg.ty }, v.drag);
    }
    const pw = pop ? 24 : 12;
    for (const key in P) P[key] = this.spring('p_' + key, tg[key], pw, 0.6, dt);

    // ---- balanced legs: hips drop and sit back so the centre of mass stays over the board ----
    // ankle -> shin (0.31) -> knee -> thigh (0.33) -> hip. Shin angle k comes from crouch depth; the hip's
    // fore/aft offset is solved so torso + legs balance over the feet, then the thigh angle follows from it.
    const cphi = Math.cos(s.stance + v.skid);
    // speeding up pushes the torso back, braking pitches it forward (then it recovers)
    const acc = (s.speed - (this.prevSpeed ?? s.speed)) / Math.max(dt, 1e-3);
    this.prevSpeed = s.speed;
    this.accS = damp(this.accS || 0, clamp(acc, -25, 25), 5, dt);
    const px = this.spring('px', ground ? clamp(-this.accS * 0.035, -0.22, 0.22) * cphi : 0, 9, 0.45, dt);
    const pitch = -P.tz;                                          // > 0: chest toward the toes
    const heel = ground ? clamp(this.spring('heel', -v.lean * cphi, 9, 0.5, dt), -0.8, 0.8) : 0;
    // hip height from crouch depth; hip fore/aft from a mass balance (torso 60%, thighs 25%, shins 15%):
    // as the chest comes forward and the knees push out, the hips sit back to keep the CoM over the feet
    const hipH = this.hipY - 0.62 * 0.38 * cc;
    const kneeEst = 0.31 * Math.sin(0.6 * Math.acos(1 - 0.38 * cc));
    let hipX = -(0.18 * Math.sin(pitch) + 0.062 * kneeEst / 0.31) / 0.725;
    hipX += 0.12 * Math.min(0, heel);                             // heel-side carve: sit back into it
    // two-bone IK, ankle (0, 0.2) -> hip (hipX, hipH), knee bends forward (+x)
    const SH = 0.31, TH = 0.33, hx = hipX, hy = hipH - 0.2;
    const d = Math.min(SH + TH - 1e-4, Math.max(0.12, Math.hypot(hx, hy)));
    const alpha = Math.atan2(hx, hy), beta = Math.acos(clamp((SH * SH + d * d - TH * TH) / (2 * SH * d), -1, 1));
    const sa = alpha + beta, kx = SH * Math.sin(sa), ky = SH * Math.cos(sa);
    const ta = Math.atan2(hx - kx, hy - ky);
    for (let i = 0; i < 2; i++) { this.legs[i].rotation.z = -sa; this.knees[i].rotation.z = sa - ta; }
    this.upper.position.set(kx + TH * Math.sin(ta), 0.2 + ky + TH * Math.cos(ta), 0);

    // near a stall: nervous windmilling arms
    const wm = ground ? stallK : 0, wa = Math.sin(t * 10) * 1.4 * wm, wb = Math.cos(t * 10) * 1.4 * wm;
    // wings flutter in the wind: elbows swing out about the shoulder-hand line, harder with speed
    const flap = Math.sin(t * 9) * (0.08 + 0.17 * clamp(s.speed / 30, 0, 1)) * this.wingK;
    this.armF.rotation.set(P.fx + wa + wobble * 2, P.fy + flap, P.fz + wb);
    this.armB.rotation.set(P.bx - wa - wobble * 2, P.by - flap, P.bz - wb);
    this.elbows[0].rotation.z = P.fe;
    this.elbows[1].rotation.z = P.be;
    this.upper.rotation.set(px, P.ty, P.tz);
    const leanSH = v.lean * cphi;
    this.headG.rotation.set(flipK * 0.25 - px * 0.6, -P.ty * 0.7, -P.tz * 0.75 - leanSH * 0.45); // eyes level, on the slope
    this.headG.position.y = 1.5 - this.hipY + Math.sin(t * 4.8) * 0.008 * cruise;

    // snow kicked up by the dragging hand
    if (v.drag > 0.3 && this.onCarveDrag) {
      this.dragAcc += v.drag * 90 * dt;
      const n = Math.floor(this.dragAcc);
      if (n > 0) { this.dragAcc -= n; this.mittens[1].getWorldPosition(_v1); this.onCarveDrag(_v1, n); }
    }

    // scarf streams back with speed, droops when slow; counter-rotated so it trails in switch/spins
    const sp = clamp(s.speed / 25, 0, 1);
    this.scarfTail.rotation.y = -(s.stance + s.spin + v.skid) + Math.sin(t * 11) * 0.25 * sp;
    this.scarfTail.rotation.x = -0.9 + 0.95 * sp + Math.sin(t * 9) * 0.1 * sp;
  }
}
