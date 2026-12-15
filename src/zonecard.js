// Zone title card: the zone's name drifts in under the speedometer as you enter it.
import { zoneAt, ZONES } from './config.js';

const SUBTITLE = {
  open: 'carve your own line', slalom: 'thread the gaps', forest: 'stay on the cut', park: 'send it',
  ridge: 'stay on top', crevasse: 'mind the gaps', creek: 'ice ahead', lake: 'keep it straight', glades: 'pick a line', village: "the whole town's out",
};

export class ZoneCard {
  constructor() {
    const el = this.el = document.createElement('div');
    Object.assign(el.style, {
      position: 'fixed', left: '50%', top: '18px', transform: 'translate(-50%, 0)', textAlign: 'center',
      color: '#fff', pointerEvents: 'none', opacity: '0', zIndex: 5, whiteSpace: 'nowrap',
      textShadow: '0 2px 18px rgba(40,30,70,0.55), 0 1px 2px rgba(40,30,70,0.6)',
      transition: 'opacity 0.6s ease, transform 0.9s cubic-bezier(.2,.8,.2,1), letter-spacing 1.4s ease',
    });
    el.innerHTML = '<div data-n style="font-family:\'Bungee\',sans-serif;font-size:18px;text-transform:uppercase"></div>' +
      '<div data-s style="margin-top:1px;font-size:10px;letter-spacing:0.32em;text-transform:uppercase;opacity:0.8"></div>';
    document.body.appendChild(el);
    this.name = el.querySelector('[data-n]');
    this.sub = el.querySelector('[data-s]');
    this.last = -1;
    this.t = 9;
  }

  reset() { this.last = -1; this.t = 9; this.el.style.opacity = '0'; }

  update(dt, z, active) {
    const zone = active ? zoneAt(z) : null;
    if (zone && zone.index !== this.last) {
      this.last = zone.index;
      this.name.textContent = ZONES[zone.type].name;
      this.sub.textContent = SUBTITLE[zone.type] || '';
      this.t = 0;
      // restart the entrance: start wide and low, settle in
      this.el.style.transition = 'none';
      this.el.style.transform = 'translate(-50%, -8px)'; this.name.style.letterSpacing = '0.45em';
      void this.el.offsetWidth;
      this.el.style.transition = 'opacity 0.6s ease, transform 0.9s cubic-bezier(.2,.8,.2,1)';
      this.name.style.transition = 'letter-spacing 1.4s cubic-bezier(.2,.8,.2,1)';
      this.el.style.opacity = '1'; this.el.style.transform = 'translate(-50%, 0)'; this.name.style.letterSpacing = '0.18em';
    }
    this.t += dt;
    if (this.t > 2.4 && this.el.style.opacity !== '0') { this.el.style.opacity = '0'; this.el.style.transform = 'translate(-50%, -10px)'; }
    if (!active && this.el.style.opacity !== '0') this.el.style.opacity = '0';
  }
}
