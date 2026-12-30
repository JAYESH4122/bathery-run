/**
 * The first drive: five short prompts, each cleared by doing the thing it asks.
 * No pause, no pop-ups to dismiss; a player who already knows simply drives
 * through them.
 */

type Device = 'keyboard' | 'gamepad' | 'touch';
export interface CoachState { speed: number; steer: number; brake: number; throttle: number; handbrake: boolean; goalDistance: number | null; device: Device }

interface Step { text: Record<Device, string>; done(s: CoachState, held: number, shown: number): boolean; holds?(s: CoachState): boolean }

const STEPS: Step[] = [
  {
    text: { keyboard: 'Hold <b>W</b> to pull away.', gamepad: 'Squeeze <b>RT</b> to pull away.', touch: 'Hold <b>GAS</b> to pull away.' },
    done: (s) => s.speed > 4,
  },
  {
    text: { keyboard: 'Steer with <b>A</b> and <b>D</b>. Traffic keeps to the left here.', gamepad: 'Steer with the <b>left stick</b>. Traffic keeps to the left here.', touch: 'Slide your <b>left thumb</b> to steer. Traffic keeps to the left here.' },
    holds: (s) => Math.abs(s.steer) > 0.3 && s.speed > 2,
    done: (_s, held) => held > 1.2,
  },
  {
    text: { keyboard: 'Brake early with <b>S</b>. <b>Space</b> is the handbrake.', gamepad: 'Brake early with <b>LT</b>. <b>A</b> is the handbrake.', touch: 'Brake early with <b>BRAKE</b>. Hold it when stopped to reverse.' },
    holds: (s) => s.brake > 0.3 || s.handbrake,
    done: (_s, held) => held > 0.5,
  },
  {
    text: { keyboard: 'Follow the yellow line on the map to the gold beam, and stop in the ring.', gamepad: 'Follow the yellow line on the map to the gold beam, and stop in the ring.', touch: 'Follow the yellow line on the map to the gold beam, and stop in the ring.' },
    done: (s, _h, shown) => shown > 14 || (s.goalDistance !== null && s.goalDistance < 60),
  },
  {
    text: { keyboard: 'Stuck? <b>R</b> puts you back on the road. <b>Esc</b> pauses: jobs and settings are there.', gamepad: 'Stuck? <b>Y</b> puts you back on the road. <b>Start</b> pauses: jobs and settings are there.', touch: 'Stuck? <b>RESET</b> puts you back on the road. <b>II</b> pauses: jobs and settings are there.' },
    done: (_s, _h, shown) => shown > 8,
  },
];

export class Onboarding {
  private step = -1;
  private held = 0;
  private shown = 0;
  private gap = 0;
  private device: Device | '' = '';
  active = false;

  constructor(private readonly el: HTMLElement, private readonly onDone: () => void) {}

  /** Start from the first prompt. */
  begin() {
    this.active = true;
    this.step = -1;
    this.gap = 1.5;
    this.el.classList.remove('on');
  }

  stop() {
    this.active = false;
    this.el.classList.remove('on');
  }

  /** Which prompt is showing (0-based), or -1 between prompts. */
  get index() {
    return this.step;
  }

  update(dt: number, s: CoachState) {
    if (!this.active) return;
    if (this.gap > 0) {
      // A breath between prompts, so they do not strobe past a quick player.
      if ((this.gap -= dt) > 0) return;
      this.step++;
      if (this.step >= STEPS.length) {
        this.stop();
        this.onDone();
        return;
      }
      this.held = this.shown = 0;
      this.device = '';
    }
    const step = STEPS[this.step];
    if (s.device !== this.device) {
      this.device = s.device;
      this.el.innerHTML = `<small>${this.step + 1} of ${STEPS.length}</small>${step.text[s.device]}`;
      this.el.classList.add('on');
    }
    this.shown += dt;
    if (step.holds?.(s)) this.held += dt;
    if (this.shown > 1 && step.done(s, this.held, this.shown)) {
      this.el.classList.remove('on');
      this.gap = 0.9;
    }
  }
}

export const ONBOARDING_STEPS = STEPS.length;
