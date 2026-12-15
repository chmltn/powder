// world.js: obstacles, kickers and orbs, spawned per chunk from SECTIONS/BIOMES data
// with seeded randomness, and despawned behind the player.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD, TUNING, SECTIONS, ZONES, densityAt, zoneAt } from './config.js';
import { needleNormalMap, rockNormalMap } from './textures.js';
import { Village } from './village.js';
import { heightAt, baseHeight, centerX, corridorHalfAt, ledgeNear, funPathX, slotDepthAt, slotsIn, CREVASSE_REACH, kickerInCell, kickerProfile, makeRng } from './terrain.js';

function tint(geo, hex) {
  const c = new THREE.Color(hex), n = geo.attributes.position.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const jitterHash = (a, b, c) => { const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return v - Math.floor(v); };

// A conifer: stacked, ragged tiers with snow settled on each tier's upper part.
// o: { tiers, rad, hgt, step, shrink, seg, snow (0..1 coverage), trunkH, seed }
function makeConifer(pal, o) {
  const trunkH = o.trunkH ?? 1.5;
  const parts = [tint(new THREE.CylinderGeometry(0.16, 0.24, trunkH, 6).translate(0, trunkH / 2, 0), pal.trunk)];
  const snow = new THREE.Color(pal.treeTop), dark = new THREE.Color(pal.treeDark), mid = new THREE.Color(pal.tree);
  const seg = o.seg ?? 8, seed = o.seed ?? 0, snowAmt = o.snow ?? 0.5;
  let y = trunkH - 0.25, rad = o.rad, hgt = o.hgt;
  const c = new THREE.Color();
  for (let t = 0; t < o.tiers; t++) {
    const g = new THREE.ConeGeometry(rad, hgt, seg, 2);
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      let px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const ty = py / hgt + 0.5; // 0 at the tier's base, 1 at its tip
      const ang = Math.round(((Math.atan2(pz, px) + Math.PI) / (2 * Math.PI)) * seg) % seg;
      if (ty < 0.99) {
        const j = 0.8 + 0.4 * jitterHash(ang, t, seed);              // ragged outline
        px *= j; pz *= j;
        if (ty < 0.01) py -= 0.25 * jitterHash(ang, t + 9, seed);    // branch tips droop
      }
      pos.setXYZ(i, px, py, pz);
      // snow sits on top and spills down unevenly; more snow = lower snowline
      const line = 0.75 - snowAmt * 0.6;
      const sn = smooth(line - 0.15, line + 0.2, ty + (jitterHash(ang, t + 3, seed) - 0.5) * 0.45);
      c.copy(t % 2 ? mid : dark).lerp(snow, sn * 0.95);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.rotateY(t * 0.9 + seed).translate(0, y + hgt / 2, 0);
    parts.push(g);
    y += hgt * (o.step ?? 0.55); rad *= o.shrink ?? 0.74; hgt *= 0.88;
  }
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  return geo;
}

// A small pine buried under snow: lumpy white blobs ("snow ghost"), low enough to jump.
function makeSnowGhost(pal, seed) {
  const snow = new THREE.Color(pal.treeTop), shade = new THREE.Color(pal.snowShade), green = new THREE.Color(pal.treeDark);
  const parts = [];
  const blobs = [[0, 0.55, 0, 0.95], [0.1, 1.35, -0.05, 0.72], [-0.05, 1.95, 0.05, 0.48], [0, 2.35, 0, 0.25]];
  blobs.forEach(([x, y, z, r], k) => {
    const g = new THREE.IcosahedronGeometry(r, 1);
    const pos = g.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
      const kk = 0.85 + 0.3 * jitterHash(Math.round(px * 40), Math.round(py * 40) + k * 7, Math.round(pz * 40) + seed);
      pos.setXYZ(i, px * kk, py * kk * 0.9, pz * kk);
      // a few dark needles peek out low on each blob
      const peek = jitterHash(Math.round(px * 9), Math.round(py * 9), seed + k) > 0.86 && py < 0 ? 0.6 : 0;
      c.copy(snow).lerp(shade, smooth(0.2, -0.9, py / r) * 0.5).lerp(green, peek);
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.translate(x, y, z);
    parts.push(g.index ? g.toNonIndexed() : g);
  });
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  return geo;
}

// A bare, dead snag with a few upswept branches, snow lying along their tops.
function makeSnag(pal, seed) {
  const bark = new THREE.Color(pal.trunk).multiplyScalar(0.85), snow = new THREE.Color(pal.treeTop);
  const parts = [];
  const paint = (g) => {
    g.computeVertexNormals();
    const n = g.attributes.normal, col = new Float32Array(n.count * 3), c = new THREE.Color();
    for (let i = 0; i < n.count; i++) {
      c.copy(bark).lerp(snow, smooth(0.35, 0.8, n.getY(i)));
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  parts.push(paint(new THREE.CylinderGeometry(0.1, 0.3, 6, 6).translate(0, 3, 0).toNonIndexed()));
  for (let b = 0; b < 6; b++) {
    const len = 1.2 + jitterHash(b, 1, seed) * 1.6, y = 1.8 + b * 0.7 + jitterHash(b, 2, seed) * 0.4;
    const g = new THREE.CylinderGeometry(0.03, 0.09, len, 5).translate(0, len / 2, 0)
      .rotateZ(-(0.7 + jitterHash(b, 3, seed) * 0.5)).rotateY(b * 2.4 + seed).translate(0, y, 0).toNonIndexed();
    parts.push(paint(g));
  }
  const geo = mergeGeometries(parts);
  return geo;
}

// Tree kinds: geometry + how likely, how wide the hitbox is, and where it appears.
function makeTreeKinds(pal) {
  const kinds = [
    { name: 'pine', geo: makeConifer(pal, { tiers: 4, rad: 1.75, hgt: 2.3, seg: 7, snow: 0.45, seed: 0 }), w: 3, hit: 0.75, floor: true },
    { name: 'pine', geo: makeConifer(pal, { tiers: 5, rad: 1.65, hgt: 2.3, seg: 8, snow: 0.6, seed: 1 }), w: 3, hit: 0.75, floor: true },
    { name: 'pine', geo: makeConifer(pal, { tiers: 4, rad: 1.55, hgt: 2.2, seg: 9, snow: 0.3, seed: 2 }), w: 2, hit: 0.75, floor: true },
    { name: 'spruce', geo: makeConifer(pal, { tiers: 8, rad: 1.15, hgt: 1.7, step: 0.6, shrink: 0.86, seg: 8, snow: 0.55, trunkH: 1.2, seed: 3 }), w: 2.5, hit: 0.6, floor: true },
    { name: 'fir', geo: makeConifer(pal, { tiers: 3, rad: 2.3, hgt: 2.8, step: 0.5, shrink: 0.7, seg: 9, snow: 0.85, trunkH: 1.0, seed: 4 }), w: 1.5, hit: 1.0, floor: false },
    { name: 'ghost', geo: makeSnowGhost(pal, 5), w: 1.6, hit: 0.85, floor: true },
    { name: 'ghost', geo: makeSnowGhost(pal, 9), w: 1.0, hit: 0.85, floor: true },
    { name: 'snag', geo: makeSnag(pal, 6), w: 0.8, hit: 0.35, floor: false },
  ];
  for (const k of kinds) { k.geo.computeBoundingBox(); k.top = k.geo.boundingBox.max.y; }
  return kinds;
}

// A lumpy boulder with snow resting on its upward faces.
function makeRock(pal) {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 0.78 + 0.4 * jitterHash(Math.round(x * 50), Math.round(y * 50), Math.round(z * 50));
    pos.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal, col = new Float32Array(pos.count * 3);
  const rock = new THREE.Color(pal.rock), snow = new THREE.Color(pal.snow), c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) { // non-indexed: colour per face by its upward-ness
    const ny = (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3;
    c.copy(rock).lerp(snow, smooth(0.45, 0.75, ny));
    for (let v = 0; v < 3; v++) { col[(i + v) * 3] = c.r; col[(i + v) * 3 + 1] = c.g; col[(i + v) * 3 + 2] = c.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function isClear(clear, x, z, pad) {
  for (const c of clear) {
    const dx = x - c.x, dz = z - c.z, r = c.r + pad;
    if (dx * dx + dz * dz < r * r) return false;
  }
  return true;
}

export class World {
  constructor(scene, pal) {
    this.scene = scene;
    this.chunks = new Map();
    this.village = new Village();
    this.crevWallMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.crevLipMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.treeKinds = makeTreeKinds(pal);
    this.treeTint = [new THREE.Color(0xfff2e6), new THREE.Color(0xe2f0ff), new THREE.Color(0xd8e8d8)]; // warm / cool / mossy
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3(); this._c = new THREE.Color();
    this.treeMat = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true,
      normalMap: needleNormalMap(), normalScale: new THREE.Vector2(0.7, 0.7),
    });
    this.rockGeo = makeRock(pal);
    this.rockMat = new THREE.MeshLambertMaterial({
      vertexColors: true, flatShading: true,
      normalMap: rockNormalMap(), normalScale: new THREE.Vector2(0.8, 0.8),
    });
    // orbs: a small faceted gem (~0.45 m tall) + a soft additive sprite glow, all shared
    this.orbGeo = new THREE.OctahedronGeometry(0.2, 0).scale(1, 1.3, 1);
    this.orbMat = new THREE.MeshLambertMaterial({
      color: pal.orb, emissive: pal.orbGlow, emissiveIntensity: 0.75, flatShading: true,
    });
    const gc = document.createElement('canvas');
    gc.width = gc.height = 64;
    const gx = gc.getContext('2d'), grd = gx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)');
    grd.addColorStop(0.25, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    gx.fillStyle = grd;
    gx.fillRect(0, 0, 64, 64);
    const glowTex = new THREE.CanvasTexture(gc);
    glowTex.colorSpace = THREE.SRGBColorSpace;
    this.glowMat = new THREE.SpriteMaterial({
      map: glowTex, color: pal.orbGlow, transparent: true, opacity: 0.6,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.kickerMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    this.kickerCol = new THREE.Color(pal.kicker);
    this.lipCol = new THREE.Color(pal.kickerLip);
  }

  reset() {
    for (const i of [...this.chunks.keys()]) this.despawn(i);
    this.village.reset();
  }

  update(dt, playerZ, time) {
    const pc = Math.floor(playerZ / WORLD.chunkLen);
    const lo = pc - WORLD.chunksBehind, hi = pc + WORLD.chunksAhead;
    for (const i of [...this.chunks.keys()]) if (i < lo || i > hi) this.despawn(i);
    // spawn at most one chunk per frame (start-up/restart still fills everything at once)
    let spawned = 0;
    for (let i = lo; i <= hi; i++) {
      if (this.chunks.has(i)) continue;
      if ((spawned || this.holdSpawn) && this.chunks.size > 2) break; // one heavy build per frame
      this.spawn(i); spawned++;
    }
    if (pc !== this.shadowChunk) { // only trees/rocks near the rider cast shadows
      this.shadowChunk = pc;
      for (const [i, ch] of this.chunks) {
        const near = i >= pc - 1 && i <= pc + 1;
        for (const m of ch.objects) if (m.castShadow !== undefined && !m.isSprite && !m.userData.noShadow) m.castShadow = near && !ch.orbs.some((o) => o.mesh === m);
      }
    }
    this.village.update(this.chunks, dt, playerZ, time);
    for (const ch of this.chunks.values()) {
      for (const o of ch.orbs) {
        if (o.taken) {
          // pickup pop: quick swell, then shrink away while rising
          if (o.pop < 0) continue;
          o.pop += dt;
          const t = o.pop / 0.28;
          if (t >= 1) { o.mesh.visible = false; o.pop = -1; continue; }
          o.mesh.scale.setScalar(t < 0.25 ? 1 + t * 4 : 2 * (1 - (t - 0.25) / 0.75));
          o.mesh.position.y += dt * 3;
          o.mesh.rotation.y += dt * 18;
          continue;
        }
        o.mesh.position.y = o.y + Math.sin(time * 2.2 + o.phase) * 0.12;
        o.mesh.rotation.y = time * 1.8 + o.phase;
      }
    }
  }

  spawn(i) {
    const L = WORLD.chunkLen, z0 = i * L, z1 = z0 + L;
    const H = (z) => corridorHalfAt(z);
    const dens = densityAt(z0 + L / 2);
    const r = makeRng(i, 7);
    const ch = { objects: [], geos: [], obstacles: [], orbs: [], trees: {}, instanced: [] };
    this.chunks.set(i, ch);
    const clear = []; // keep-out circles so trees/rocks avoid kickers, landings and orb lines

    // kickers (their shape lives in terrain.heightAt; we add the mesh + an orb arc)
    const kc = WORLD.kickerCell;
    for (let c = Math.floor((z0 - 30) / kc); c <= Math.floor((z1 + 10) / kc); c++) {
      const k = kickerInCell(c);
      if (!k) continue;
      clear.push({ x: k.x, z: k.z + k.len * 0.5, r: k.len * 0.5 + k.w + 4 });
      clear.push({ x: k.x, z: k.z + k.len + 16, r: 13 });
      clear.push({ x: k.x, z: k.z - 12, r: 6 });
      if (k.z >= z0 && k.z < z1) { this.addKicker(ch, k); this.addKickerOrbs(ch, k, clear); }
    }

    // crevasses: crisp ice walls dropping into darkness, with overhanging snow lips
    for (const sl of slotsIn(z0, z1)) this.addCrevasse(ch, sl);

    // hand-placed section items
    for (const sec of SECTIONS) {
      for (const it of sec.items || []) {
        const z = sec.from + it.at;
        if (it.type === 'kicker' || z < z0 || z >= z1) continue;
        let x = centerX(z) + (it.dx || 0);
        if (it.offPath) { const px = funPathX(z); x = px + (px > centerX(z) ? -it.offPath : it.offPath); }
        if (it.type === 'rock') this.addRock(ch, x, z, it.size || 1.2, r);
        else if (it.type === 'tree') this.addTree(ch, x, z, it.size || 1.2);
        else if (it.type === 'orbLine') this.addOrbLine(ch, r, z0, clear, { z, dx: it.dx || 0, n: it.n, amp: it.amp });
      }
    }

    // procedural content
    this.pathOrbs(ch, z0, z1);
    const offPath = (x, z, pad) => Math.abs(x - funPathX(z)) > pad; // keep the fun path clear

    // edge forest: a mix of singles and groves (one big tree with smaller ones huddled around)
    const edgeN = Math.floor(dens.edgeTrees * 0.75 + r());
    for (let n = 0; n < edgeN; n++) {
      const z = z0 + r() * L, side = r() < 0.5 ? -1 : 1;
      const x = centerX(z) + side * (H(z) - 8 + Math.pow(r(), 1.6) * 55);
      const sc = 0.8 + r() * 0.9;
      if (!isClear(clear, x, z, 1) || !offPath(x, z, 5)) continue;
      this.addTree(ch, x, z, sc);
      if (r() < 0.45) {
        const m = 2 + Math.floor(r() * 4);
        for (let g = 0; g < m; g++) {
          const a = r() * 6.28, d = 2.2 + r() * 4.5;
          const gx = x + Math.cos(a) * d, gz = z + Math.sin(a) * d;
          if (isClear(clear, gx, gz, 1) && offPath(gx, gz, 5)) this.addTree(ch, gx, gz, sc * (0.45 + r() * 0.45));
        }
      }
    }
    const floorN = Math.floor(dens.floorTrees + r());
    for (let n = 0; n < floorN; n++) {
      const z = z0 + r() * L, x = centerX(z) + (r() * 2 - 1) * (H(z) - 6), sc = 0.8 + r() * 0.6;
      if (isClear(clear, x, z, 3) && !ledgeNear(z) && offPath(x, z, 4.5)) this.addTree(ch, x, z, sc, undefined, true);
    }
    const rockN = Math.floor(dens.rocks + r());
    for (let n = 0; n < rockN; n++) {
      const z = z0 + r() * L, x = centerX(z) + (r() * 2 - 1) * (H(z) - 4), size = 0.7 + r() * 1.0;
      if (isClear(clear, x, z, 2) && !ledgeNear(z) && offPath(x, z, 4.5)) this.addRock(ch, x, z, size, r);
    }
    this.zoneLayouts(ch, r, z0, z1, H);
    this.flushTrees(ch);
    this.shadowChunk = null; // re-evaluate shadow casters next update
  }

  // Layouts for zones that need structure, not scatter. Built per chunk from the zone's seed,
  // so everything lines up across chunk borders.
  zoneLayouts(ch, r, z0, z1, H) {
    const seen = new Set();
    for (let z = z0; z < z1; z += 10) {
      const zone = zoneAt(z);
      if (!zone || seen.has(zone.index)) continue;
      seen.add(zone.index);
      const def = ZONES[zone.type];
      if (def.forestPath) this.forestPath(ch, zone, Math.max(z0, zone.from), Math.min(z1, zone.to), H);
      if (def.slalom) this.slalomGates(ch, zone, Math.max(z0, zone.from), Math.min(z1, zone.to), H);
      if (def.ridge) this.ridgeRocks(ch, zone, z0, z1, r);
      if (def.village) this.village.build(ch, zone, z0, z1, this);
    }
  }

  // Knife Ridge: a few low rocks right on the spine to hop (1 early on, 3 at full difficulty)
  ridgeRocks(ch, zone, z0, z1, r) {
    const n = 1 + Math.round(2 * zone.prog), a = zone.from + 90, b = zone.to - 70;
    for (let k = 0; k < n; k++) {
      const z = a + ((k + 0.5) / n) * (b - a);
      if (z < z0 || z >= z1) continue;
      this.addRock(ch, funPathX(z), z, 0.62, r);
    }
  }

  // Dense forest filling the run, with one winding path cut through it. Orbs mark the path.
  forestPath(ch, zone, za, zb, H) {
    const pathX = funPathX;
    // on bends the cut runs diagonally, so widen the x-gap to keep the true (perpendicular) width
    const slopeK = (z) => Math.hypot(1, (pathX(z + 1) - pathX(z - 1)) / 2);
    const halfW = (z) => {
      const into = z - zone.from, left = zone.to - z, prog = Math.min(1, into / (zone.to - zone.from));
      const w = 7.5 - 2.5 * prog;                 // the cut narrows as you go deeper
      const open = Math.min(smooth(0, 45, into), smooth(0, 35, left)); // funnel in, spill out
      return w + (1 - open) * 60;
    };
    const STEP = 4.2;
    for (let z = Math.ceil(za / STEP) * STEP; z < zb; z += STEP) {
      const px = pathX(z), hw = halfW(z), c = centerX(z), Hz = H(z) + 28;
      for (let x = c - Hz; x <= c + Hz; x += STEP) {
        const jx = x + (jitterHash(Math.round(x), Math.round(z), 21) - 0.5) * 3;
        const jz = z + (jitterHash(Math.round(x), Math.round(z), 22) - 0.5) * 3;
        if (Math.abs(jx - pathX(jz)) < (hw + 2.0) * slopeK(jz)) continue;
        if (jitterHash(Math.round(x), Math.round(z), 23) < 0.12) continue; // a few holes so it isn't a grid
        this.addTree(ch, jx, jz, 0.75 + jitterHash(Math.round(x), Math.round(z), 24) * 0.7);
      }

    }
  }

  // Slalom: walls of boulders and small trees across the run, each with one gap, alternating
  // sides so you have to swing left-right-left. Orbs sit in the gaps.
  slalomGates(ch, zone, za, zb, H) {
    const prog0 = zone.prog;
    // a gate at every swing of the fun path (where it's furthest out), so the gaps alternate sides
    const zAt = (k) => zone.from + ((Math.PI / 2 + k * Math.PI - zone.phase0) * zone.wl) / (2 * Math.PI);
    let g = Math.ceil(((zone.phase0 + ((za - zone.from) * 2 * Math.PI) / zone.wl) - Math.PI / 2) / Math.PI) - 1;
    for (; ; g++) {
      const z = zAt(g);
      if (z >= zb) break;
      if (z < za || z < zone.from + 55 || z > zone.to - 30) continue;
      const c = centerX(z), Hz = H(z);
      const gx = funPathX(z);
      const gap = 5 - 1 * prog0 + 2.4; // clear half-width + the biggest boulder's radius
      for (let x = c - Hz - 4; x <= c + Hz + 4; x += 2.6) {
        if (Math.abs(x - gx) < gap) continue;
        const u = jitterHash(Math.round(x * 3), g, zone.index + 5);
        const zz = z + (u - 0.5) * 2.5;
        if (u < 0.55) this.addRock(ch, x, zz, 0.9 + u, Math.random);
        else this.addTree(ch, x, zz, 0.7 + u * 0.5, undefined, true);
      }
    }
  }

  // Orbs along the fun path: runs of 8 with short breathers (continuous in slalom/forest).
  // Skipped where a kicker's own arc of orbs takes over, and over ledge drops.
  pathOrbs(ch, z0, z1) {
    const SP = 5.5;
    for (let z = Math.ceil(z0 / SP) * SP; z < z1; z += SP) {
      const zone = zoneAt(z), def = zone && ZONES[zone.type];
      const slot = ((Math.round(z / SP) % 11) + 11) % 11;
      if (!(def && (def.slalom || def.forestPath)) && slot > 7) continue;
      if (z < 40) continue;
      let nearKicker = false;
      for (let c = Math.floor((z - 40) / WORLD.kickerCell); c <= Math.floor((z + 20) / WORLD.kickerCell); c++) {
        const k = kickerInCell(c);
        if (k && z > k.z - 16 && z < k.z + k.len + 30) nearKicker = true;
      }
      if (nearKicker || ledgeNear(z)) continue;
      const x = funPathX(z);
      // over an open crevasse the orbs arc up: a hint to jump (rim height + a little lift)
      let lift = 0;
      for (const dz of [-9, -6, -3, 0, 3, 6, 9]) if (slotDepthAt(x, z + dz) > 2) lift = Math.max(lift, 2.4 - Math.abs(dz) * 0.18);
      const sd = slotDepthAt(x, z);
      this.addOrb(ch, x, heightAt(x, z) + sd + 1.0 + lift, z);
    }
  }

  addCrevasse(ch, sl) {
    const cx = centerX(sl.z), W = corridorHalfAt(sl.z) + CREVASSE_REACH + 4, STEP = 1.5;
    const wallPos = [], wallCol = [], lipPos = [], lipCol = [];
    const top = new THREE.Color(0xcfeaf5), mid = new THREE.Color(0x4f8db0), deep = new THREE.Color(0x07101f), snow = new THREE.Color(0xf4f6fb);
    const quad = (P, C, a, b, c, d, ca, cb, cc, cd) => {
      P.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (const col of [ca, cb, cc, ca, cc, cd]) C.push(col.r, col.g, col.b);
    };
    for (const side of [-1, 1]) {
      for (let x = cx - W; x < cx + W; x += STEP) {
        const x2 = x + STEP, xm = x + STEP / 2;
        const zc = (xx) => sl.z + (xx - cx) * sl.tilt;
        if (slotDepthAt(xm, zc(xm)) < 6) continue; // bridges and the faded ends get no wall
        const rimZ = (xx) => zc(xx) + side * sl.hw, outZ = (xx) => rimZ(xx) + side * 0.9;
        const y1 = heightAt(x, outZ(x)), y2 = heightAt(x2, outZ(x2));
        const zA = rimZ(x) - side * 0.25, zB = rimZ(x2) - side * 0.25; // wall face, just inside the rim
        // ice wall: pale at the lip, blue, then black far down
        quad(wallPos, wallCol, [x, y1 - 0.5, zA], [x2, y2 - 0.5, zB], [x2, y2 - 7, zB], [x, y1 - 7, zA], top, top, mid, mid);
        quad(wallPos, wallCol, [x, y1 - 7, zA], [x2, y2 - 7, zB], [x2, y2 - 30, zB], [x, y1 - 30, zA], mid, mid, deep, deep);
        // snow lip: flat cap that overhangs the wall a little, with a short rounded face
        const o = side * 0.55, back = side * 1.4;
        quad(lipPos, lipCol, [x, y1 + 0.12, zA + back], [x2, y2 + 0.12, zB + back], [x2, y2 + 0.18, zB - o], [x, y1 + 0.18, zA - o], snow, snow, snow, snow);
        quad(lipPos, lipCol, [x, y1 + 0.18, zA - o], [x2, y2 + 0.18, zB - o], [x2, y2 - 0.55, zB - o * 0.4], [x, y1 - 0.55, zA - o * 0.4], snow, snow, top, top);
      }
    }
    for (const [P, C, mat] of [[wallPos, wallCol, this.crevWallMat], [lipPos, lipCol, this.crevLipMat]]) {
      if (!P.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      g.computeVertexNormals();
      ch.geos.push(g);
      const m = this.add(ch, new THREE.Mesh(g, mat));
      m.receiveShadow = mat === this.crevLipMat;
    }
  }

  despawn(i) {
    const ch = this.chunks.get(i);
    if (!ch) return;
    for (const m of ch.objects) this.scene.remove(m);
    for (const g of ch.geos) g.dispose();
    for (const m of ch.instanced) m.dispose();
    this.chunks.delete(i);
  }

  add(ch, mesh) {
    this.scene.add(mesh);
    ch.objects.push(mesh);
    return mesh;
  }

  // Pick a tree kind with weights (deterministic from position). onFloor = out on the run.
  pickTree(x, z, onFloor) {
    const u = jitterHash(Math.round(x * 10), Math.round(z * 10), 17);
    const ks = this.treeKinds.filter((k) => !onFloor || k.floor);
    let tot = 0; for (const k of ks) tot += k.w;
    let acc = 0;
    for (const k of ks) { acc += k.w / tot; if (u <= acc) return this.treeKinds.indexOf(k); }
    return 0;
  }

  // Trees are batched per chunk into one InstancedMesh per kind (see flushTrees).
  addTree(ch, x, z, sc, kind, onFloor = false) {
    const gy = heightAt(x, z);
    const ki = kind ?? this.pickTree(x, z, onFloor);
    const k = this.treeKinds[ki];
    const h1 = jitterHash(Math.round(x * 7), Math.round(z * 7), 3), h2 = jitterHash(Math.round(x * 5), Math.round(z * 5), 4);
    const sx = sc * (0.85 + h1 * 0.3), sy = sc * (0.8 + h2 * 0.55);
    (ch.trees[ki] ||= []).push({ x, y: gy - 0.15, z, sx, sy, rot: (x * 7.13 + z * 3.1) % 6.28, lx: (h1 - 0.5) * 0.12, lz: (h2 - 0.5) * 0.12, t: h1 * 0.6 + h2 * 0.4, b: 0.86 + h2 * 0.2 });
    ch.obstacles.push({ x, z, r: k.hit * sx, top: gy + k.top * sy - 0.15, type: 'tree' });
  }

  flushTrees(ch) {
    for (const ki in ch.trees) {
      const list = ch.trees[ki], k = this.treeKinds[ki];
      const mesh = new THREE.InstancedMesh(k.geo, this.treeMat, list.length);
      list.forEach((t, i) => {
        this._e.set(t.lx, t.rot, t.lz);
        this._m.compose(this._p.set(t.x, t.y, t.z), this._q.setFromEuler(this._e), this._s.set(t.sx, t.sy, t.sx));
        mesh.setMatrixAt(i, this._m);
        const tint = this.treeTint[Math.floor(t.t * 3) % 3];
        mesh.setColorAt(i, this._c.setRGB(t.b, t.b, t.b).multiply(tint));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.castShadow = true;
      this.add(ch, mesh);
      ch.instanced.push(mesh);
    }
    ch.trees = {};
  }

  addRock(ch, x, z, size, r) {
    const gy = heightAt(x, z);
    const sx = size * (0.8 + r() * 0.5), sy = size * (0.55 + r() * 0.35), sz = size * (0.8 + r() * 0.5);
    const m = this.add(ch, new THREE.Mesh(this.rockGeo, this.rockMat));
    m.scale.set(sx, sy, sz);
    m.rotation.set(r() * 0.4, r() * 6.28, r() * 0.4);
    m.position.set(x, gy - sy * 0.25, z);
    m.castShadow = true;
    m.receiveShadow = true;
    ch.obstacles.push({ x, z, r: Math.max(sx, sz) * 0.8, top: gy + sy * 0.7, type: 'rock' });
  }

  addOrb(ch, x, y, z) {
    const m = this.add(ch, new THREE.Mesh(this.orbGeo, this.orbMat));
    const glow = new THREE.Sprite(this.glowMat);
    glow.scale.setScalar(1.3);
    m.add(glow);
    m.rotation.z = 0.25;
    m.position.set(x, y, z);
    ch.orbs.push({ mesh: m, x, y, z, taken: false, pop: -1, phase: x * 0.3 + z * 0.1 });
  }

  addOrbLine(ch, r, z0, clear, opts) {
    const n = opts?.n ?? 7 + Math.floor(r() * 6);
    const startZ = opts?.z ?? z0 + r() * (WORLD.chunkLen - 10);
    const off = opts?.dx ?? (r() * 2 - 1) * corridorHalfAt(startZ) * 0.6;
    const amp = opts ? opts.amp || 0 : r() * 6;
    const ph = r() * 6.28;
    for (let j = 0; j < n; j++) {
      const z = startZ + j * 4.5, x = centerX(z) + off + Math.sin(ph + j * 0.45) * amp;
      this.addOrb(ch, x, heightAt(x, z) + 1.0, z);
      clear.push({ x, z, r: 3 });
    }
  }

  // a few orbs leading up the ramp, then an arc tracing the expected flight
  addKickerOrbs(ch, k, clear) {
    const v = WORLD.arcSpeed, g = TUNING.gravity;
    for (let a = 0; a < 3; a++) {
      const z = k.z - 14 + a * 4.5;
      this.addOrb(ch, k.x, heightAt(k.x, z) + 1.0, z);
    }
    const lipZ = k.z + k.len;
    const lipY = baseHeight(k.x, lipZ) + k.h;
    const baseSlope = baseHeight(k.x, lipZ + 0.5) - baseHeight(k.x, lipZ - 0.5);
    const vy0 = (baseSlope + (2 * k.h) / k.len) * v;
    for (let n = 0, t = 0.15; n < 14; n++, t += 0.14) {
      const z = lipZ + v * t, y = lipY + vy0 * t - 0.5 * g * t * t;
      if (y < heightAt(k.x, z) + 0.7) break;
      this.addOrb(ch, k.x, y + 0.9, z);
      clear.push({ x: k.x, z, r: 2 });
    }
  }

  addKicker(ch, k) {
    const pos = [], col = [], N = 8, hw = k.w / 2;
    const P = (u, s, top) => {
      const x = k.x + s * hw, z = k.z + u, b = baseHeight(x, z);
      return [x, top ? b + k.h * kickerProfile(u / k.len) + 0.02 : b - 0.5, z];
    };
    const quad = (a, b, c, d, color) => {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let i = 0; i < 6; i++) col.push(color.r, color.g, color.b);
    };
    for (let i = 0; i < N; i++) {
      const u0 = (i / N) * k.len, u1 = ((i + 1) / N) * k.len;
      quad(P(u0, -1, 1), P(u0, 1, 1), P(u1, 1, 1), P(u1, -1, 1), i === N - 1 ? this.lipCol : this.kickerCol);
      quad(P(u0, -1, 0), P(u0, -1, 1), P(u1, -1, 1), P(u1, -1, 0), this.kickerCol);
      quad(P(u0, 1, 0), P(u1, 1, 0), P(u1, 1, 1), P(u0, 1, 1), this.kickerCol);
    }
    quad(P(k.len, -1, 0), P(k.len, -1, 1), P(k.len, 1, 1), P(k.len, 1, 0), this.lipCol);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    ch.geos.push(geo);
    const m = this.add(ch, new THREE.Mesh(geo, this.kickerMat));
    m.castShadow = true;
    m.receiveShadow = true;
  }

  // Returns the obstacle hit (or null); pushes an 'orb' event per orb collected.
  // nearest jumpable obstacle (rock) straight ahead on the rider's line, as a distance in metres (autopilot)
  rockAhead(s, range = 14) {
    const pc = Math.floor(s.z / WORLD.chunkLen), fx = Math.sin(s.heading), fz = Math.cos(s.heading);
    let best = Infinity;
    for (let i = pc; i <= pc + 1; i++) {
      const ch = this.chunks.get(i);
      if (!ch) continue;
      for (const o of ch.obstacles) {
        if (o.type !== 'rock') continue;
        const dx = o.x - s.x, dz = o.z - s.z, along = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (along > 0 && along < range && side < o.r + TUNING.riderRadius + 0.4) best = Math.min(best, along);
      }
    }
    return best;
  }

  collide(s, ev) {
    const pc = Math.floor(s.z / WORLD.chunkLen), rr = TUNING.riderRadius, or2 = TUNING.orbRadius ** 2;
    let hit = null;
    for (let i = pc - 1; i <= pc + 1; i++) {
      const ch = this.chunks.get(i);
      if (!ch) continue;
      for (const o of ch.obstacles) {
        const dx = s.x - o.x, dz = s.z - o.z, r = o.r + rr;
        if (!hit && dx * dx + dz * dz < r * r && s.y < o.top) hit = o;
      }
      for (const o of ch.orbs) {
        if (o.taken) continue;
        const dx = s.x - o.x, dy = s.y + 0.9 - o.mesh.position.y, dz = s.z - o.z;
        if (dx * dx + dy * dy + dz * dz < or2) {
          o.taken = true;
          o.pop = 0; // update() animates the pickup pop, then hides it
          ev.push({ type: 'orb', x: o.x, y: o.mesh.position.y, z: o.z });
        }
      }
    }
    return hit;
  }
}
