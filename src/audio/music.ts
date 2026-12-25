import { BEATS, Composer, midiToHz, moodFor, type Mood, type Note, type Scene } from './compose';
import type { Mixer } from './mixer';

/**
 * Plays what the Composer writes: a drone, a plucked string, a breathy flute
 * and soft hand-drum strokes, all synthesised. Bars are scheduled a little
 * ahead of the audio clock so timing never depends on the frame rate.
 */
export class Music {
  private readonly composer = new Composer();
  private out!: GainNode;
  private send!: GainNode;
  private drone!: GainNode;
  private droneFilter!: BiquadFilterNode;
  private started = false;
  private barIndex = 0;
  private nextBar = 0;
  private mood: Mood = moodFor({ night: 0, rain: 0, urgency: 0 });
  private readonly plucks = new Map<number, AudioBuffer>();
  /** 0..1 overall presence; fades so the music can step back. */
  level = 1;

  constructor(private readonly mixer: Mixer) {}

  start() {
    if (this.started || !this.mixer.ready) return;
    this.started = true;
    const { ctx } = this.mixer;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.mixer.music);
    this.send = ctx.createGain();
    this.send.gain.value = 0.55;
    this.out.connect(this.send).connect(this.mixer.reverb);

    // Drone: tonic and fifth, slightly detuned pairs, slowly breathing.
    this.drone = ctx.createGain();
    this.drone.gain.value = 0.065;
    this.droneFilter = ctx.createBiquadFilter();
    this.droneFilter.type = 'lowpass';
    this.droneFilter.frequency.value = 620;
    this.droneFilter.Q.value = 0.8;
    this.droneFilter.connect(this.drone).connect(this.out);
    const tonic = midiToHz(this.mood.tonic - 12);
    for (const [ratio, gain] of [[1, 0.5], [1.5, 0.3], [2, 0.32], [0.5, 0.35]] as const) {
      for (const detune of [-5, 5]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.value = tonic * ratio;
        o.detune.value = detune;
        g.gain.value = gain * 0.5;
        o.connect(g).connect(this.droneFilter);
        o.start();
      }
    }
    const breathe = ctx.createOscillator(), depth = ctx.createGain();
    breathe.frequency.value = 0.11;
    depth.gain.value = 220;
    breathe.connect(depth).connect(this.droneFilter.frequency);
    breathe.start();
    this.nextBar = this.mixer.now + 1.5;
  }

  /** Call every frame (or so) with what is going on; schedules any bars that are due. */
  update(scene: Scene) {
    if (!this.started) return;
    const now = this.mixer.now;
    this.out.gain.setTargetAtTime(this.level, now, 0.8);
    while (this.nextBar < now + 0.45) {
      // The mood can only change on a bar line.
      this.mood = moodFor(scene);
      const beat = 60 / this.mood.tempo;
      // If the tab was asleep, don't play a backlog: pick up from now.
      if (this.nextBar < now - 0.1) this.nextBar = now + 0.05;
      for (const n of this.composer.bar(this.barIndex, this.mood)) this.play(n, this.nextBar + n.at * beat, n.dur * beat);
      this.barIndex++;
      this.nextBar += BEATS * beat;
    }
  }

  private play(n: Note, t: number, dur: number) {
    if (n.voice === 'pluck') this.pluck(n, t);
    else if (n.voice === 'flute') this.flute(n, t, dur);
    else this.drum(n, t);
  }

  /** Karplus-Strong plucked string, rendered once per pitch and cached. */
  private string(midi: number): AudioBuffer {
    let buf = this.plucks.get(midi);
    if (buf) return buf;
    const { ctx } = this.mixer, sr = ctx.sampleRate;
    // The averaging filter below adds half a sample of delay, so the line is that much shorter.
    const n = Math.max(2, Math.round(sr / midiToHz(midi) - 0.5)), len = Math.floor(sr * 2.4);
    buf = ctx.createBuffer(1, len, sr);
    const d = buf.getChannelData(0);
    // The pluck: noise, softened so the string is mellow rather than twangy.
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const v = Math.random() * 2 - 1;
      prev = prev + 0.45 * (v - prev);
      d[i] = prev;
    }
    // Each trip round the string loses a little, the highs first.
    const decay = 0.9972 - 0.0009 * Math.max(0, (midi - 60) / 12);
    for (let i = n + 1; i < len; i++) d[i] = decay * 0.5 * (d[i - n] + d[i - n - 1]);
    d[n] = d[0];
    // Fade the very end so the buffer never clicks.
    for (let i = 0; i < 2000; i++) d[len - 1 - i] *= i / 2000;
    this.plucks.set(midi, buf);
    return buf;
  }

  private pluck(n: Note, t: number) {
    const { ctx } = this.mixer;
    const src = ctx.createBufferSource();
    src.buffer = this.string(n.midi);
    if (n.from !== undefined && n.from !== n.midi) {
      // Slide into the note, as a finger would along the string.
      src.playbackRate.setValueAtTime(Math.pow(2, (n.from - n.midi) / 12), t);
      src.playbackRate.exponentialRampToValueAtTime(1, t + 0.09);
    }
    const g = ctx.createGain();
    g.gain.value = n.vel * 0.8;
    const pan = ctx.createStereoPanner();
    pan.pan.value = -0.25;
    src.connect(g).connect(pan).connect(this.out);
    src.start(t);
  }

  private flute(n: Note, t: number, dur: number) {
    const { ctx } = this.mixer;
    const f = midiToHz(n.midi);
    const g = ctx.createGain(), peak = n.vel * 0.24;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.09);
    g.gain.setTargetAtTime(peak * 0.8, t + 0.12, 0.3);
    g.gain.setTargetAtTime(0, t + dur - 0.05, 0.1);
    const pan = ctx.createStereoPanner();
    pan.pan.value = 0.3;
    g.connect(pan).connect(this.out);
    const stop = t + dur + 0.6;
    const vibrato = ctx.createOscillator(), vd = ctx.createGain();
    vibrato.frequency.value = 5.2;
    vd.gain.setValueAtTime(0, t);
    vd.gain.linearRampToValueAtTime(f * 0.006, t + Math.min(0.5, dur * 0.6));
    vibrato.connect(vd);
    vibrato.start(t);
    vibrato.stop(stop);
    for (const [mult, type, level] of [[1, 'sine', 1], [2, 'sine', 0.22], [3, 'triangle', 0.06]] as const) {
      const o = ctx.createOscillator(), og = ctx.createGain();
      o.type = type;
      if (n.from !== undefined && n.from !== n.midi) {
        o.frequency.setValueAtTime(midiToHz(n.from) * mult, t);
        o.frequency.exponentialRampToValueAtTime(f * mult, t + 0.12);
      } else o.frequency.setValueAtTime(f * mult, t);
      vd.connect(o.frequency);
      og.gain.value = level;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(stop);
    }
    // Breath.
    const air = ctx.createBufferSource();
    air.buffer = this.mixer.noise;
    air.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f * 2;
    bp.Q.value = 1.2;
    const ag = ctx.createGain();
    ag.gain.value = 0.35;
    air.connect(bp).connect(ag).connect(g);
    air.start(t, Math.random());
    air.stop(stop);
  }

  private drum(n: Note, t: number) {
    const { ctx } = this.mixer;
    const g = ctx.createGain();
    g.connect(this.out);
    if (n.voice === 'thom') {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(118, t);
      o.frequency.exponentialRampToValueAtTime(64, t + 0.18);
      g.gain.setValueAtTime(n.vel * 0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.4);
    } else {
      // A ringing finger stroke on the treble head: a pitched tap plus a little skin noise.
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(midiToHz(this.mood.tonic + 12), t);
      g.gain.setValueAtTime(n.vel * 0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      o.connect(g);
      o.start(t);
      o.stop(t + 0.14);
      const src = ctx.createBufferSource();
      src.buffer = this.mixer.noise;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2100;
      bp.Q.value = 2.5;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(n.vel * 0.2, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
      src.connect(bp).connect(ng).connect(this.out);
      src.start(t, Math.random(), 0.05);
    }
  }
}
