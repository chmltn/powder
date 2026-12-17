// The size of the screen we draw to. Everything sizes itself from here, not from innerWidth/innerHeight.
const q = new URLSearchParams(globalThis.location?.search ?? '');
export const TOUCH = q.has('touch') ||
  (!!globalThis.matchMedia?.('(pointer: coarse)').matches && (globalThis.navigator?.maxTouchPoints ?? 0) > 0);

export const view = { w: 1, h: 1, ratio: Math.min(globalThis.devicePixelRatio || 1, 1.5) };

export function measure() {
  let w = globalThis.innerWidth ?? 1, h = globalThis.innerHeight ?? 1;
  if (TOUCH && globalThis.navigator?.standalone) {
    // iOS home-screen app: it covers the whole screen, but WebKit can report a viewport that is short by
    // the notch inset on either axis (797 x 343 on an 844 x 390 iPhone 14), so use the screen itself.
    const long = Math.max(screen.width, screen.height), short = Math.min(screen.width, screen.height);
    const [sw, sh] = w > h ? [long, short] : [short, long];
    if (Math.abs(sw - w) < 100 && Math.abs(sh - h) < 100) { w = sw; h = sh; } // not an iPad split view
  }
  view.w = w; view.h = h;
  if (TOUCH) {
    const st = document.documentElement.style;
    st.setProperty('--vw', w + 'px'); st.setProperty('--vh', h + 'px');
  }
  return view;
}

if (globalThis.addEventListener) {
  measure();
  addEventListener('resize', measure); // registered first, so every other resize handler sees the new size
}
