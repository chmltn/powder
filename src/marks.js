// Crash marks: a gouge where the board's edge dug in, plus a skid trail wherever the tumbling body
// scrapes the snow. Thin strips draped on the height field; cleared on restart.
import * as THREE from 'three';
import { heightAt } from './terrain.js';

const MAX_SEG = 600;

export class CrashMarks {
  constructor(scene) {
    this.geo = new THREE.BufferGeometry();
    this.pos = new Float32Array(MAX_SEG * 6 * 3);
    this.col = new Float32Array(MAX_SEG * 6 * 4);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, fog: true,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
    this.n = 0;
    this.last = null;
    this.c = new THREE.Color();
  }

  reset() { this.n = 0; this.last = null; this.geo.setDrawRange(0, 0); }

  // one quad from a to b (x/z), `w` wide, colour/alpha fading at the ends
  seg(ax, az, bx, bz, w, rgb, aA, aB) {
    if (this.n >= MAX_SEG) return;
    const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1, nx = (-dz / L) * w * 0.5, nz = (dx / L) * w * 0.5;
    const P = [[ax - nx, az - nz, aA], [ax + nx, az + nz, aA], [bx + nx, bz + nz, aB], [bx - nx, bz - nz, aB]];
    const order = [0, 1, 2, 0, 2, 3];
    let p = this.n * 18, c = this.n * 24;
    for (const i of order) {
      const [x, z, a] = P[i];
      this.pos[p++] = x; this.pos[p++] = heightAt(x, z) + 0.04; this.pos[p++] = z;
      this.col[c++] = rgb.r; this.col[c++] = rgb.g; this.col[c++] = rgb.b; this.col[c++] = a;
    }
    this.n++;
    this.geo.attributes.position.needsUpdate = this.geo.attributes.color.needsUpdate = true;
    this.geo.setDrawRange(0, this.n * 6);
  }

  // the edge catching: a dark gouge with bright churned snow either side, along the line of travel
  gouge(x, z, heading, speed) {
    const len = 1.5 + Math.min(4, speed * 0.18), fx = Math.sin(heading), fz = Math.cos(heading), rx = fz, rz = -fx;
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps, t1 = (i + 1) / steps, w = 0.32 * Math.sin(Math.PI * (t0 + t1) / 2) + 0.08;
      const a0 = Math.sin(Math.PI * t0) * 0.85 + 0.1, a1 = Math.sin(Math.PI * t1) * 0.85 + 0.1;
      const ax = x + fx * len * t0, az = z + fz * len * t0, bx = x + fx * len * t1, bz = z + fz * len * t1;
      this.seg(ax, az, bx, bz, w, this.c.setHex(0x6e7d9c), a0, a1);                       // the cut
      for (const sd of [-1, 1]) {                                                        // spoil either side
        const o = sd * (w * 0.5 + 0.12);
        this.seg(ax + rx * o, az + rz * o, bx + rx * o, bz + rz * o, 0.18, this.c.setHex(0xffffff), a0 * 0.9, a1 * 0.9);
      }
    }
  }

  // the board's edge biting in: a narrow cut exactly under the board (its position and angle at impact),
  // then the skid it carves as momentum drags it on in the direction of travel
  edgeCut(x, z, yaw, heading, speed) {
    const ax = Math.sin(yaw), az = Math.cos(yaw), half = 0.95;
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const t0 = -half + (2 * half * i) / steps, t1 = -half + (2 * half * (i + 1)) / steps;
      const a0 = 0.95 - Math.abs(t0) * 0.25, a1 = 0.95 - Math.abs(t1) * 0.25;
      this.seg(x + ax * t0, z + az * t0, x + ax * t1, z + az * t1, 0.2, this.c.setHex(0x5d6c8c), a0, a1);
      for (const sd of [-1, 1]) {
        const ox = az * sd * 0.2, oz = -ax * sd * 0.2;
        this.seg(x + ax * t0 + ox, z + az * t0 + oz, x + ax * t1 + ox, z + az * t1 + oz, 0.14, this.c.setHex(0xffffff), a0 * 0.9, a1 * 0.9);
      }
    }
    const len = Math.min(5, speed * 0.15), fx = Math.sin(heading), fz = Math.cos(heading);
    for (let i = 0; i < 6; i++) {
      const t0 = (len * i) / 6, t1 = (len * (i + 1)) / 6, f0 = 0.6 * (1 - i / 6), f1 = 0.6 * (1 - (i + 1) / 6);
      this.seg(x + fx * t0, z + fz * t0, x + fx * t1, z + fz * t1, 0.45, this.c.setHex(0x8796b5), f0, f1);
    }
  }

  // follow a tumbling piece: lay a soft skid while it's on the snow
  trail(p, width = 0.55) {
    const onSnow = p.y - heightAt(p.x, p.z) < 0.45;
    if (!onSnow) { this.last = null; return; }
    if (!this.last) { this.last = { x: p.x, z: p.z }; return; }
    const d = Math.hypot(p.x - this.last.x, p.z - this.last.z);
    if (d < 0.35) return;
    this.seg(this.last.x, this.last.z, p.x, p.z, width, this.c.setHex(0x8f9cba), 0.45, 0.45);
    this.last = { x: p.x, z: p.z };
  }
}
