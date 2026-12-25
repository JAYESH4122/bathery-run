import type { Mixer } from './mixer';

export interface AmbienceState {
  rain: number;
  day: number;
  night: number;
  wet: number;
  /** 0 open country, 1 the middle of town. */
  town: number;
  /** 0..1, how much traffic is close by. */
  traffic: number;
}

/**
 * The air around the jeep, synthesised: rain, thunder, birds by day, crickets
 * and frogs after dark, and the hum of passing traffic. Continuous beds are
 * gains on shared noise; creatures are short voices scheduled at random.
 */
export class Ambience {
  private rainHiss!: GainNode;
  private rainBody!: GainNode;
  private rainLow!: GainNode;
  private canopy!: GainNode;
  private crickets!: GainNode;
  private hum!: GainNode;
  private started = false;
  private birdIn = 2;
  private frogIn = 3;
  private koelIn = 20;
  private patterIn = 0;

  constructor(private readonly mixer: Mixer, private readonly rnd: () => number = Math.random) {}

  start() {
    if (this.started || !this.mixer.ready) return;
    this.started = true;
    const { ctx } = this.mixer, out = this.mixer.ambience;
    const noise = this.mixer.noiseSource();
    const band = (type: BiquadFilterType, freq: number, q: number, from: AudioNode = noise) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      from.connect(f).connect(g).connect(out);
      return g;
    };
    this.rainHiss = band('highpass', 4200, 0.3);
    this.rainBody = band('bandpass', 1300, 0.5);
    this.rainLow = band('lowpass', 260, 0.5);
    // Drops on the jeep's canvas top: short thuds, scheduled one by one.
    this.canopy = ctx.createGain();
    this.canopy.gain.value = 0;
    this.canopy.connect(out);
    this.hum = band('lowpass', 170, 0.8);

    // Crickets: a high tone chopped at ~32 Hz, itself coming and going in chirps.
    const tone = ctx.createOscillator();
    tone.frequency.value = 4350;
    const chop = ctx.createGain();
    chop.gain.value = 0;
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 32;
    const depth = ctx.createGain();
    depth.gain.value = 0.5;
    lfo.connect(depth).connect(chop.gain);
    const swell = ctx.createOscillator();
    swell.frequency.value = 0.9;
    const swellDepth = ctx.createGain();
    swellDepth.gain.value = 0.5;
    swell.connect(swellDepth).connect(chop.gain);
    this.crickets = ctx.createGain();
    this.crickets.gain.value = 0;
    tone.connect(chop).connect(this.crickets).connect(out);
    tone.start();
    lfo.start();
    swell.start();
  }

  update(dt: number, s: AmbienceState) {
    if (!this.started) return;
    const t = this.mixer.now;
    const set = (g: GainNode, v: number, tc = 0.4) => g.gain.setTargetAtTime(v, t, tc);
    set(this.rainHiss, s.rain * s.rain * 0.055);
    set(this.rainBody, s.rain * 0.1);
    set(this.rainLow, s.rain * 0.1);
    set(this.canopy, Math.min(1, s.rain * 1.4) * 0.3);
    set(this.crickets, s.night * (1 - s.rain) * (1 - 0.5 * s.town) * 0.022, 1.5);
    set(this.hum, Math.min(1, s.traffic) * 0.22 + s.town * 0.02, 0.3);

    if (s.rain > 0.05) {
      this.patterIn -= dt;
      while (this.patterIn <= 0) {
        this.patterIn += (0.012 + this.rnd() * 0.05) / s.rain;
        this.patter(t + this.rnd() * 0.05);
      }
    }
    // Birds: busiest in the first light, quiet in rain and in the heat of the day.
    const dawn = s.day * (1 - s.day) * 4;
    const birds = s.day * (1 - s.rain * 0.9) * (0.45 + 0.55 * dawn) * (1 - 0.5 * s.town);
    if ((this.birdIn -= dt * birds) <= 0) {
      this.birdIn = 0.5 + this.rnd() * 2.6;
      this.chirp(t);
    }
    if ((this.koelIn -= dt * birds) <= 0) {
      this.koelIn = 14 + this.rnd() * 26;
      this.koel(t);
    }
    // Frogs love wet ground after dark.
    const frogs = Math.max(s.wet, s.rain) * (0.35 + 0.65 * s.night);
    if ((this.frogIn -= dt * frogs) <= 0) {
      this.frogIn = 0.35 + this.rnd() * 1.6;
      this.frog(t);
    }
  }

  private pan(to: AudioNode, amount = 1): StereoPannerNode {
    const p = this.mixer.ctx.createStereoPanner();
    p.pan.value = (this.rnd() * 2 - 1) * amount;
    p.connect(to);
    return p;
  }

  private patter(t: number) {
    const { ctx } = this.mixer;
    const src = ctx.createBufferSource();
    src.buffer = this.mixer.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 500 + this.rnd() * 1600;
    f.Q.value = 1.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.05 + this.rnd() * 0.1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    src.connect(f).connect(g).connect(this.pan(this.canopy, 0.6));
    src.start(t, this.rnd() * 1.5, 0.06);
  }

  /** A small bird: a handful of quick, high, sliding notes. */
  private chirp(t: number) {
    const { ctx } = this.mixer;
    const out = this.pan(this.mixer.ambience);
    const base = 2600 + this.rnd() * 2600, n = 2 + Math.floor(this.rnd() * 5), loud = 0.02 + this.rnd() * 0.03;
    const step = 0.07 + this.rnd() * 0.07;
    for (let i = 0; i < n; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      const at = t + i * step, f = base * (0.9 + this.rnd() * 0.3);
      o.frequency.setValueAtTime(f, at);
      o.frequency.exponentialRampToValueAtTime(f * (this.rnd() < 0.5 ? 1.35 : 0.75), at + 0.05);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(loud, at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
      o.connect(g).connect(out);
      o.start(at);
      o.stop(at + 0.08);
    }
  }

  /** The koel's rising two-note call, repeated and climbing: the sound of a Kerala morning. */
  private koel(t: number) {
    const { ctx } = this.mixer;
    const out = this.pan(this.mixer.ambience);
    const send = ctx.createGain();
    send.gain.value = 0.5;
    out.connect(send).connect(this.mixer.reverb);
    const calls = 3 + Math.floor(this.rnd() * 3);
    for (let i = 0; i < calls; i++) {
      const at = t + i * 0.62, f = 760 * Math.pow(1.045, i);
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(f, at);
      o.frequency.setValueAtTime(f, at + 0.13);
      o.frequency.exponentialRampToValueAtTime(f * 1.5, at + 0.24);
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(0.04, at + 0.04);
      g.gain.setValueAtTime(0.04, at + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.42);
      o.connect(g).connect(out);
      o.start(at);
      o.stop(at + 0.45);
    }
  }

  private frog(t: number) {
    const { ctx } = this.mixer;
    const out = this.pan(this.mixer.ambience);
    const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'sawtooth';
    const pitch = 150 + this.rnd() * 190;
    o.frequency.value = pitch;
    f.type = 'bandpass';
    f.frequency.value = pitch * 4.5;
    f.Q.value = 3;
    const pulses = 4 + Math.floor(this.rnd() * 5), rate = 0.045 + this.rnd() * 0.02, loud = 0.02 + this.rnd() * 0.035;
    g.gain.setValueAtTime(0, t);
    for (let i = 0; i < pulses; i++) {
      g.gain.setValueAtTime(loud, t + i * rate);
      g.gain.exponentialRampToValueAtTime(loud * 0.05, t + i * rate + rate * 0.8);
    }
    g.gain.setValueAtTime(0, t + pulses * rate);
    o.connect(f).connect(g).connect(out);
    o.start(t);
    o.stop(t + pulses * rate + 0.02);
  }

  /** Thunder after a flash. A short `delay` means close: louder, with a crack on the front. */
  thunder(delay: number) {
    if (!this.started) return;
    const { ctx } = this.mixer, t = this.mixer.now + delay;
    const near = Math.max(0, 1 - delay / 3.8);
    const src = ctx.createBufferSource();
    src.buffer = this.mixer.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(260 + near * 500, t);
    f.frequency.exponentialRampToValueAtTime(55, t + 3.5);
    const g = ctx.createGain(), loud = 0.25 + near * 0.6, len = 4 + this.rnd() * 3;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud, t + 0.06);
    // Rolling: a few swells on the way down.
    for (let i = 1; i <= 4; i++) g.gain.linearRampToValueAtTime(loud * (0.75 - i * 0.15) * (0.6 + this.rnd() * 0.6), t + (len * i) / 5);
    g.gain.linearRampToValueAtTime(0, t + len);
    src.connect(f).connect(g).connect(this.mixer.ambience);
    g.connect(this.mixer.reverb);
    src.start(t, this.rnd());
    src.stop(t + len + 0.1);
    if (near > 0.45) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.mixer.noise;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1400;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(near * 0.3, t);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      crack.connect(hp).connect(cg).connect(this.mixer.ambience);
      crack.start(t, this.rnd(), 0.4);
    }
  }
}
