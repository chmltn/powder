// Autopilot (?autopilot): the game plays itself for trailers and recordings. Rides the orb line,
// tucks on the straights, and on a big enough launch throws one trick that fits the hang time.
import { TUNING } from './config.js';
import { funPathX, heightAt } from './terrain.js';

export const AUTOPILOT = typeof location !== 'undefined' && new URLSearchParams(location.search).has('autopilot');

let plan = null;
export function autopilot(ps, c, world) {
  c.brake = c.grab = false;
  if (ps.grounded) {
    plan = null;
    const look = 9 + ps.speed * 0.2;
    const want = Math.atan2(funPathX(ps.z + look) - ps.x, look);
    c.left = want > ps.heading + 0.04;
    c.right = want < ps.heading - 0.04;
    c.tuck = ps.speed < 26 && Math.abs(want - ps.heading) < 0.12;
    // hop rocks on the line: hold Space briefly, let go just before the rock
    const d = world ? world.rockAhead(ps) : Infinity, rel = ps.speed * 0.22 + 1.2;
    c.jump = d > rel && d < rel + Math.max(2, ps.speed * 0.14);
    if (c.jump) c.left = c.right = false;
    return;
  }
  c.left = c.right = c.jump = c.tuck = false;
  if (!plan && ps.airTime > 0.08) { // time until we're back down at this ground height (conservative on a downslope)
    // the highest ground just ahead is where we'll come down (don't count air over a gap as hang time)
    let gy = -Infinity;
    for (let k = 0; k <= 16; k += 4) gy = Math.max(gy, heightAt(ps.x, ps.z + k));
    const g = TUNING.gravity, h = Math.max(0, ps.y - gy);
    const air = (ps.vy + Math.sqrt(Math.max(0, ps.vy * ps.vy + 2 * g * h))) / g;
    plan = air > (2 * Math.PI) / TUNING.flipRate + 0.55 ? 'flip'
      : air > (2 * Math.PI) / TUNING.spinRate + 0.45 ? 'spin360'
      : air > Math.PI / TUNING.spinRate + 0.4 ? 'spin180' : 'none';
  }
  // let go early enough that the rotation coasts to a clean landing
  if (plan === 'flip') c.jump = Math.abs(ps.flip) + Math.abs(ps.flipVel) / 6 < 2 * Math.PI - 0.1;
  else if (plan === 'spin360') c.left = Math.abs(ps.spin) + Math.abs(ps.spinVel) / 6 < 2 * Math.PI - 0.1;
  else if (plan === 'spin180') c.left = Math.abs(ps.spin) + Math.abs(ps.spinVel) / 6 < Math.PI - 0.1;
}
