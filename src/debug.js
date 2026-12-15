// Section tester: ?debug (or ?zone=ridge) shows a picker; every zone becomes the chosen type and the run
// starts right at the first zone (no warmup). Keys 1-9 / 0 restart into a section from anywhere.
import { DEBUG, ZONES } from './config.js';

const PICKS = [
  ['open', 'Open Powder'], ['slalom', 'Boulder Gates'], ['forest', 'Pine Cut'], ['park', 'Kicker Park'],
  ['ridge', 'Knife Ridge'], ['crevasse', 'Crevasse Field'], ['creek', 'Creek → Lake'], ['lake', 'Frozen Lake'],
  ['glades', 'Glades'], [null, 'Normal (random)'], ['village', 'Snowfall Village'],
];

export function initDebug(restartInto) {
  const q = new URLSearchParams(location.search);
  const z = q.get('zone');
  if (z && ZONES[z]) DEBUG.zone = z;
  if (q.has('diff')) DEBUG.prog = Math.max(0, Math.min(1, Number(q.get('diff')) || 0));
  if ((!q.has('debug') && !DEBUG.zone) || q.has('autopilot')) return;

  const bar = document.createElement('div');
  Object.assign(bar.style, {
    position: 'fixed', left: '12px', bottom: '12px', zIndex: 20, display: 'flex', flexWrap: 'wrap', gap: '6px',
    maxWidth: '60vw', font: '600 12px "Avenir Next", system-ui, sans-serif',
  });
  const btns = [];
  PICKS.forEach(([type, label], i) => {
    const b = document.createElement('button');
    b.textContent = `${i < 10 ? (i + 1) % 10 : 'V'} ${label}`;
    Object.assign(b.style, {
      padding: '6px 10px', borderRadius: '999px', border: '1px solid rgba(255,255,255,0.5)', cursor: 'pointer',
      background: 'rgba(40,30,70,0.45)', color: '#fff', backdropFilter: 'blur(4px)',
    });
    b.onclick = () => { pick(type); b.blur(); };
    btns.push([type, b]);
    bar.appendChild(b);
  });
  // difficulty: 'auto' grows with distance; pinning it applies to every zone in the run
  const diff = document.createElement('label');
  Object.assign(diff.style, { display: 'flex', alignItems: 'center', gap: '6px', padding: '4px 10px', borderRadius: '999px',
    background: 'rgba(40,30,70,0.45)', color: '#fff', border: '1px solid rgba(255,255,255,0.5)' });
  const range = document.createElement('input');
  range.type = 'range'; range.min = '-10'; range.max = '100'; range.step = '10';
  range.value = DEBUG.prog == null ? '-10' : String(Math.round(DEBUG.prog * 100));
  const val = document.createElement('span');
  const show = () => { val.textContent = DEBUG.prog == null ? 'auto' : `${Math.round(DEBUG.prog * 100)}%`; };
  range.oninput = () => { const v = Number(range.value); DEBUG.prog = v < 0 ? null : v / 100; show(); };
  range.onchange = () => { range.blur(); restartInto(); };
  diff.append('Difficulty', range, val);
  show();
  bar.appendChild(diff);
  document.body.appendChild(bar);

  const mark = () => btns.forEach(([t, b]) => { b.style.background = t === DEBUG.zone ? 'rgba(220,40,50,0.85)' : 'rgba(40,30,70,0.45)'; });
  const pick = (type) => {
    DEBUG.zone = type;
    const u = new URL(location.href);
    u.searchParams.set('debug', '');
    if (type) u.searchParams.set('zone', type); else u.searchParams.delete('zone');
    history.replaceState(null, '', u.toString().replace('debug=&', 'debug&').replace(/debug=$/, 'debug'));
    mark();
    restartInto();
  };
  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyV') return pick('village');
    if (!/^Digit\d$/.test(e.code)) return;
    const n = Number(e.code.slice(5)), i = (n + 9) % 10; // 1..9 -> 0..8, 0 -> 9
    if (PICKS[i]) pick(PICKS[i][0]);
  });
  mark();
}
