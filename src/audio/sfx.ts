import type { Mixer } from './mixer';

/** One-shot sounds: horns, the phone, the payasam, the mission's beats. All synthesised. */
export class Sfx {
  private lastSplash = 0;

  constructor(private readonly mixer: Mixer) {}

  private get ok() {
    return this.mixer.ready;
  }

  /** A voice at a place in the stereo field. `pan` -1..1, `gain` after distance. */
  private out(pan: number, gain: number, reverb = 0): GainNode {
    const { ctx } = this.mixer;
    const g = ctx.createGain();
    g.gain.value = gain;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    g.connect(p).connect(this.mixer.sfx);
    if (reverb > 0) {
      const send = ctx.createGain();
      send.gain.value = reverb;
      p.connect(send).connect(this.mixer.reverb);
    }
    return g;
  }

  private tone(to: AudioNode, type: OscillatorType, freq: number, t: number, dur: number, peak: number, attack = 0.01, release = 0.05) {
    const { ctx } = this.mixer;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + Math.max(attack, dur - release));
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g).connect(to);
    o.start(t);
    o.stop(t + dur + 0.02);
    return o;
  }

  /**
   * A horn from another vehicle. `kind`: 0 car, 1 auto-rickshaw, 2 bus.
   * `pan` and `distance` (m) place it relative to the listener.
   */
  horn(kind: number, pan: number, distance: number) {
    if (!this.ok) return;
    const t = this.mixer.now + 0.02;
    const gain = 0.5 / (1 + (distance / 14) ** 2);
    if (gain < 0.01) return;
    const lp = this.mixer.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    // Far horns lose their edge.
    lp.frequency.value = 5200 / (1 + distance / 40);
    lp.connect(this.out(pan, gain, 0.25));
    if (kind === 1) {
      // Auto: two quick nasal peeps.
      for (const at of [0, 0.16]) {
        this.tone(lp, 'square', 610, t + at, 0.11, 0.16);
        this.tone(lp, 'square', 915, t + at, 0.11, 0.07);
      }
    } else if (kind === 2) {
      // Bus: a long two-note air horn.
      for (const f of [311, 392]) {
        this.tone(lp, 'sawtooth', f, t, 0.75, 0.16, 0.04, 0.12);
        this.tone(lp, 'sawtooth', f * 2.01, t, 0.75, 0.05, 0.04, 0.12);
      }
    } else {
      // Car: one or two firm beeps.
      for (const at of Math.random() < 0.5 ? [0] : [0, 0.24]) {
        this.tone(lp, 'square', 420, t + at, 0.18, 0.11);
        this.tone(lp, 'square', 525, t + at, 0.18, 0.11);
      }
    }
  }

  /** The driver's phone: a bright little three-note figure, twice. */
  phone() {
    if (!this.ok) return;
    const t = this.mixer.now + 0.05, out = this.out(0.15, 0.3, 0.1);
    const notes = [1318.5, 1568, 1975.5, 1568];
    for (let rep = 0; rep < 2; rep++) {
      notes.forEach((f, i) => {
        const at = t + rep * 0.95 + i * 0.13;
        this.tone(out, 'sine', f, at, 0.12, 0.25, 0.005, 0.06);
        this.tone(out, 'triangle', f * 2, at, 0.12, 0.05, 0.005, 0.06);
      });
    }
  }

  /** Payasam going over the side. `amount` 0..1. Rate limited: one slop at a time. */
  splash(amount: number) {
    if (!this.ok) return;
    const t = this.mixer.now;
    if (t - this.lastSplash < 0.32) return;
    this.lastSplash = t;
    const { ctx } = this.mixer;
    const out = this.out((Math.random() - 0.5) * 0.5, 0.2 + amount * 0.35);
    const src = ctx.createBufferSource();
    src.buffer = this.mixer.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.1;
    f.frequency.setValueAtTime(1500, t);
    f.frequency.exponentialRampToValueAtTime(380, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.8, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random(), 0.32);
    // The pot itself: a dull ring of bell metal.
    this.tone(out, 'sine', 196, t, 0.25, 0.12, 0.005, 0.2);
  }

  /** Something heavy set down in the back: loading and unloading. */
  thunk() {
    if (!this.ok) return;
    const { ctx } = this.mixer, t = this.mixer.now + 0.02, out = this.out(0, 0.5);
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(130, t);
    o.frequency.exponentialRampToValueAtTime(52, t + 0.16);
    g.gain.setValueAtTime(0.7, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.26);
    this.tone(out, 'sine', 392, t, 0.5, 0.06, 0.003, 0.45);
  }

  /** A short rising or falling figure for good news and bad. */
  sting(good: boolean) {
    if (!this.ok) return;
    const t = this.mixer.now + 0.05, out = this.out(0, 0.3, 0.5);
    const notes = good ? [293.66, 369.99, 440, 587.33] : [329.63, 293.66, 220];
    notes.forEach((f, i) => {
      const at = t + i * (good ? 0.13 : 0.24), last = i === notes.length - 1;
      this.tone(out, 'triangle', f, at, last ? 1.1 : 0.3, 0.3, 0.008, last ? 0.9 : 0.2);
      this.tone(out, 'sine', f * 2, at, last ? 0.9 : 0.25, 0.1, 0.008, last ? 0.8 : 0.2);
    });
  }

  /** A soft tick for new objectives and menu choices. */
  tick() {
    if (!this.ok) return;
    const t = this.mixer.now + 0.01, out = this.out(0, 0.2, 0.2);
    this.tone(out, 'sine', 880, t, 0.09, 0.3, 0.004, 0.07);
    this.tone(out, 'sine', 1320, t + 0.07, 0.14, 0.22, 0.004, 0.11);
  }
}
