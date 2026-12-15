// input.js: keyboard state with action mapping and per-frame "pressed" edges.
const MAP = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  tuck: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  jump: ['Space'],
  grab: ['ShiftLeft', 'ShiftRight', 'KeyE'],
  restart: ['KeyR'],
  log: ['KeyP', 'Tab'],      // Mountain Log (title / crash screens)
  close: ['Escape'],
};
const PREVENT = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Tab']);

export class Input {
  constructor() {
    this.down = new Set();
    this.pressedSet = new Set();
    this.anyKey = false;
    addEventListener('keydown', (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) { this.pressedSet.add(e.code); this.anyKey = true; }
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  isDown(action) { return MAP[action].some((c) => this.down.has(c)); }
  pressed(action) { return MAP[action].some((c) => this.pressedSet.has(c)); }
  anyPressed() { return this.anyKey; }

  endFrame() {
    this.pressedSet.clear();
    this.anyKey = false;
  }
}
