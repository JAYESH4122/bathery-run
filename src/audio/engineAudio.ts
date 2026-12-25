import type { Vehicle } from '../vehicle/vehicle';

/**
 * Placeholder synthesised audio (replaced by real recordings in milestone 5):
 * a diesel-ish engine note that follows rpm and load, tyre squeal from skid, wind from speed.
 * It exists now because handling can't be judged in silence.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private oscA!: OscillatorNode;
  private oscB!: OscillatorNode;
  private oscSub!: OscillatorNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private squealGain!: GainNode;
  private squealFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private rumbleGain!: GainNode;
  muted = false;

  /** Must be called from a user gesture. */
  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = (this.ctx = new Ctx());
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.value = 1.2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain).connect(this.master);
    const osc = (type: OscillatorType, gain: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(this.engineFilter);
      o.start();
      return o;
    };
    this.oscA = osc('sawtooth', 0.5);
    this.oscB = osc('square', 0.22);
    this.oscSub = osc('triangle', 0.7);

    // Shared noise source for squeal, wind and gravel rumble.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    noise.start();
    const band = (type: BiquadFilterType, freq: number, q: number) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      noise.connect(f).connect(g).connect(this.master);
      return [f, g] as const;
    };
    [this.squealFilter, this.squealGain] = band('bandpass', 1100, 7);
    [, this.windGain] = band('highpass', 900, 0.5);
    [, this.rumbleGain] = band('lowpass', 220, 0.7);
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  suspend(paused: boolean) {
    if (!this.ctx) return;
    void (paused ? this.ctx.suspend() : this.ctx.resume());
  }

  update(car: Vehicle) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const set = (p: AudioParam, v: number, tc = 0.04) => p.setTargetAtTime(v, t, tc);
    set(this.master.gain, this.muted ? 0 : 0.5, 0.05);

    // Four-cylinder firing frequency: two pulses per rev.
    const f = (car.rpm / 60) * 2;
    set(this.oscA.frequency, f);
    set(this.oscB.frequency, f * 1.503);
    set(this.oscSub.frequency, f * 0.5);
    const rpmN = car.rpm / car.cfg.redlineRpm;
    set(this.engineFilter.frequency, 260 + rpmN * 900 + car.engineLoad * 1500);
    set(this.engineGain.gain, 0.1 + car.engineLoad * 0.16 + rpmN * 0.05);

    let skid = 0, rough = 0;
    for (const w of car.wheels) {
      if (!w.contact) continue;
      if (w.surface.kind === 'asphalt') skid = Math.max(skid, w.skid);
      else rough = Math.max(rough, w.surface.bump * 20 + w.skid * 0.5);
    }
    set(this.squealGain.gain, Math.min(1, Math.max(0, skid - 0.2)) * 0.22, 0.06);
    set(this.squealFilter.frequency, 900 + Math.min(1, car.speed / 30) * 500);
    const sp = Math.min(1, car.speed / 35);
    set(this.windGain.gain, sp * sp * 0.1, 0.2);
    set(this.rumbleGain.gain, Math.min(1, rough) * Math.min(1, car.speed / 12) * 0.5, 0.1);
  }
}
