// input.js: keyboard state with action mapping and per-frame "pressed" edges.
const MAP = {
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  tuck: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  jump: ['Space'],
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
    this.virtual = new Set();   // actions held by touch controls (touch.js)
    this.virtualPressed = new Set();
    this.steer = 0;             // analog carve from the touch stick, -1..1 (+ = screen left)
    addEventListener('keydown', (e) => {
      if (PREVENT.has(e.code)) e.preventDefault();
      if (!e.repeat) { this.pressedSet.add(e.code); this.anyKey = true; }
      this.down.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }

  isDown(action) { return this.virtual.has(action) || MAP[action].some((c) => this.down.has(c)); }
  pressed(action) { return this.virtualPressed.has(action) || MAP[action].some((c) => this.pressedSet.has(c)); }
  press(action) { this.virtualPressed.add(action); this.anyKey = true; }
  anyPressed() { return this.anyKey; }

  endFrame() {
    this.pressedSet.clear();
    this.virtualPressed.clear();
    this.anyKey = false;
  }
}
