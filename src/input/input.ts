import type { DriveInput } from '../vehicle/vehicle';
import { PEDAL_RAMP } from './ramp';

export type Action = 'reset' | 'camera' | 'mute' | 'perf' | 'pause' | 'time' | 'weather';

/**
 * Keyboard, gamepad and touch merged into one DriveInput.
 * Whichever device asks for more wins, so they can be mixed freely.
 */
export class Input {
  readonly state: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** Which device was used last; drives the on-screen hints. */
  device: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';
  /** Set by tests / replays to bypass real devices. */
  override: DriveInput | null = null;

  private readonly keys = new Set<string>();
  private keyThrottle = 0;
  private keyBrake = 0;
  private lastUpdate = performance.now();
  private readonly listeners: ((a: Action) => void)[] = [];
  private padButtons: boolean[] = [];
  private readonly touch = { steer: 0, throttle: 0, brake: 0, handbrake: false };

  constructor(touchRoot: HTMLElement) {
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.device = 'keyboard';
      this.keys.add(e.code);
      const action = KEY_ACTIONS[e.code];
      if (action) {
        e.preventDefault();
        this.emit(action);
      }
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    this.setupTouch(touchRoot);
  }

  onAction(fn: (a: Action) => void) {
    this.listeners.push(fn);
  }
  private emit(a: Action) {
    for (const l of this.listeners) l(a);
  }

  private down(...codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }

  update() {
    if (this.override) {
      Object.assign(this.state, this.override);
      return;
    }
    // Keys ramp the pedals rather than switching them.
    const now = performance.now(), dt = Math.min(0.1, (now - this.lastUpdate) / 1000);
    this.lastUpdate = now;
    const ramp = (value: number, held: boolean, rise: number) => Math.max(0, Math.min(1, value + (held ? dt / rise : -dt / PEDAL_RAMP.release)));
    this.keyThrottle = ramp(this.keyThrottle, this.down('KeyW', 'ArrowUp'), PEDAL_RAMP.throttle);
    this.keyBrake = ramp(this.keyBrake, this.down('KeyS', 'ArrowDown'), PEDAL_RAMP.brake);
    let throttle = this.keyThrottle;
    let brake = this.keyBrake;
    let steer = (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0);
    let handbrake = this.down('Space');

    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected && p.mapping === 'standard') ?? null;
    if (pad) {
      const b = (i: number) => pad.buttons[i]?.value ?? 0;
      const sx = pad.axes[0] ?? 0;
      // Dead zone, then a gentle curve for fine control near centre.
      const mag = Math.max(0, Math.abs(sx) - 0.12) / 0.88;
      const padSteer = Math.sign(sx) * Math.pow(mag, 1.6);
      const padUsed = b(7) > 0.05 || b(6) > 0.05 || mag > 0 || b(0) > 0.5;
      if (padUsed) this.device = 'gamepad';
      throttle = Math.max(throttle, b(7));
      brake = Math.max(brake, b(6));
      if (Math.abs(padSteer) > Math.abs(steer)) steer = padSteer;
      handbrake ||= b(0) > 0.5 || b(5) > 0.5;
      const pressed = pad.buttons.map((x) => x.pressed);
      const edge = (i: number) => pressed[i] && !this.padButtons[i];
      if (edge(3)) this.emit('reset');
      if (edge(2)) this.emit('camera');
      if (edge(9)) this.emit('pause');
      this.padButtons = pressed;
    }

    const t = this.touch;
    throttle = Math.max(throttle, t.throttle);
    brake = Math.max(brake, t.brake);
    if (Math.abs(t.steer) > Math.abs(steer)) steer = t.steer;
    handbrake ||= t.handbrake;

    this.state.throttle = throttle;
    this.state.brake = brake;
    this.state.steer = steer;
    this.state.handbrake = handbrake;
  }

  private setupTouch(root: HTMLElement) {
    const pad = root.querySelector<HTMLElement>('[data-touch="steer"]');
    const knob = root.querySelector<HTMLElement>('[data-touch="knob"]');
    if (!pad || !knob) return;
    const RANGE = 70;
    let id = -1;
    let originX = 0;
    const setSteer = (v: number) => {
      this.touch.steer = v;
      knob.style.transform = `translateX(${v * RANGE}px)`;
    };
    pad.addEventListener('pointerdown', (e) => {
      this.device = 'touch';
      id = e.pointerId;
      originX = e.clientX;
      capture(pad, id);
      e.preventDefault();
    });
    pad.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      const v = Math.max(-1, Math.min(1, (e.clientX - originX) / RANGE));
      // Slightly progressive: small thumb movements make small corrections.
      setSteer(Math.sign(v) * Math.pow(Math.abs(v), 1.35));
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      setSteer(0);
    };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);

    const hold = (name: string, set: (on: boolean) => void) => {
      const el = root.querySelector<HTMLElement>(`[data-touch="${name}"]`);
      if (!el) return;
      const on = (e: PointerEvent) => {
        this.device = 'touch';
        capture(el, e.pointerId);
        el.classList.add('on');
        set(true);
        e.preventDefault();
      };
      const off = () => {
        el.classList.remove('on');
        set(false);
      };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
    };
    hold('gas', (on) => (this.touch.throttle = on ? 1 : 0));
    hold('brake', (on) => (this.touch.brake = on ? 1 : 0));
    hold('handbrake', (on) => (this.touch.handbrake = on));
    for (const a of ['reset', 'camera', 'pause'] as const) {
      root.querySelector<HTMLElement>(`[data-touch="${a}"]`)?.addEventListener('click', () => this.emit(a));
    }
  }
}

const KEY_ACTIONS: Record<string, Action> = {
  KeyR: 'reset',
  KeyC: 'camera',
  KeyM: 'mute',
  KeyT: 'time',
  KeyY: 'weather',
  F3: 'perf',
  Escape: 'pause',
  KeyP: 'pause',
};

/** Pointer capture is a nicety; never let it break a pedal press. */
function capture(el: HTMLElement, id: number) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* pointer already gone */
  }
}
