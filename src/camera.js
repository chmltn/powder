// camera.js: third-person chase camera that follows position + heading, with a speed FOV kick.
import * as THREE from 'three';
import { TUNING } from './config.js';
import { heightAt } from './terrain.js';

export class CameraRig {
  constructor(camera) {
    this.cam = camera;
    this.heading = 0;
    this.y = 0;
    this.fov = camera.fov;
    this.look = new THREE.Vector3();
  }

  snap(s) {
    this.heading = s.heading;
    this.y = s.y;
    this.update(0, s, true);
  }

  // After a crash: the camera stays where it is and just turns to watch the tumble.
  watch(dt, target) {
    const k = 1 - Math.exp(-3.5 * dt);
    this.look.lerp(target, k);
    this.cam.lookAt(this.look);
    this.fov += (TUNING.camFov - this.fov) * k;
    this.cam.fov = this.fov;
    this.cam.updateProjectionMatrix();
  }

  update(dt, s, instant = false) {
    const T = TUNING;
    const rate = (r) => (instant ? 1 : 1 - Math.exp(-r * dt));
    this.heading += (s.heading - this.heading) * rate(2.5); // heading is clamped, no wrap needed
    this.y += (s.y - this.y) * rate(s.grounded ? 3.5 : 2.5);  // lazier in the air so jumps read

    const spRaw = Math.max(0, Math.min(1.3, (s.speed - 8) / (T.tuckMaxSpeed - 8)));
    this.sp = (this.sp ?? spRaw) + (spRaw - (this.sp ?? spRaw)) * rate(1.5); // ease the pull-back
    const sp = Math.min(1, this.sp), e = this.sp * this.sp;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    // in the air: ease back and up a touch (grows with hang time) so you can feel the height
    const airK = s.grounded || s.crashed ? 0 : Math.min(1, Math.max(0, (s.airTime - 0.15) / 0.8));
    this.air = (this.air ?? 0) + (airK - (this.air ?? 0)) * rate(airK > (this.air ?? 0) ? 2.2 : 3.5);
    const dist = T.camDistance + e * T.camSpeedPull + this.air * 2.6, height = T.camHeight + e * T.camSpeedRise + this.air * 1.4;
    const cx = s.x - fx * dist, cz = s.z - fz * dist;
    const cy = Math.max(this.y + height, heightAt(cx, cz) + 1.0);
    // high-speed rumble (only on the snow)
    const t = performance.now() * 0.001, shake = s.grounded && !instant ? T.camShake * Math.max(0, sp - 0.6) / 0.4 : 0;
    this.cam.position.set(
      cx + shake * Math.sin(t * 37.1),
      cy + shake * Math.sin(t * 43.7 + 1.3),
      cz,
    );
    const ahead = T.camLookAhead + e * 4;
    this.look.set(s.x + fx * ahead, this.y + 1.0, s.z + fz * ahead);
    this.cam.lookAt(this.look);

    this.fov += (T.camFov + T.fovKick * sp + this.air * 4 - this.fov) * rate(2);
    if (Math.abs(this.cam.fov - this.fov) > 0.01) {
      this.cam.fov = this.fov;
      this.cam.updateProjectionMatrix();
    }
  }
}
