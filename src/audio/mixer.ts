/**
 * The one audio context and its buses. Everything the game plays goes through
 * `sfx`, `ambience` or `music`, so two sliders and a mute key govern it all.
 * It takes any BaseAudioContext, so the whole mix can be rendered offline in tests.
 */
export class Mixer {
  ctx!: BaseAudioContext;
  master!: GainNode;
  sfx!: GainNode;
  ambience!: GainNode;
  music!: GainNode;
  /** A send into a shared room reverb, used by the music and a few effects. */
  reverb!: GainNode;
  /** Two seconds of white noise, shared by everything that hisses. */
  noise!: AudioBuffer;
  muted = false;
  volume = { sound: 0.8, music: 0.6 };
  ready = false;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem('bathery.volume') ?? 'null');
      if (saved && typeof saved.sound === 'number' && typeof saved.music === 'number') this.volume = { sound: clamp01(saved.sound), music: clamp01(saved.music) };
    } catch {
      // No storage (private browsing, tests): defaults will do.
    }
  }

  /** In the browser this must be called from a user gesture. */
  start(ctx?: BaseAudioContext): boolean {
    if (this.ready) {
      this.suspend(false);
      return true;
    }
    if (!ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return false;
      ctx = new Ctx();
    }
    this.ctx = ctx;
    // A gentle limiter so a horn over thunder over music never clips.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 8;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.004;
    limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(limiter);
    const bus = () => {
      const g = ctx!.createGain();
      g.connect(this.master);
      return g;
    };
    this.sfx = bus();
    this.ambience = bus();
    this.music = bus();

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Room: noise with an exponential tail is all a small reverb needs.
    const tail = Math.floor(ctx.sampleRate * 2.2);
    const impulse = ctx.createBuffer(2, tail, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < tail; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / tail, 2.6);
    }
    const room = ctx.createConvolver();
    room.buffer = impulse;
    const wet = ctx.createGain();
    wet.gain.value = 0.5;
    this.reverb = ctx.createGain();
    this.reverb.connect(room).connect(wet).connect(this.master);

    this.ready = true;
    this.apply(0);
    return true;
  }

  /** A looping noise source; caller connects it on. */
  noiseSource(): AudioBufferSourceNode {
    const n = this.ctx.createBufferSource();
    n.buffer = this.noise;
    n.loop = true;
    n.start();
    return n;
  }

  get now() {
    return this.ctx.currentTime;
  }

  setVolume(kind: 'sound' | 'music', v: number) {
    this.volume[kind] = clamp01(v);
    try {
      localStorage.setItem('bathery.volume', JSON.stringify(this.volume));
    } catch {
      // Not saved; the setting still applies for this visit.
    }
    this.apply();
  }

  toggleMute() {
    this.muted = !this.muted;
    this.apply();
    return this.muted;
  }

  private apply(tc = 0.05) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, tc);
    this.sfx.gain.setTargetAtTime(this.volume.sound, t, tc);
    this.ambience.gain.setTargetAtTime(this.volume.sound, t, tc);
    this.music.gain.setTargetAtTime(this.volume.music, t, tc);
  }

  suspend(paused: boolean) {
    const ctx = this.ctx as AudioContext | undefined;
    if (!ctx || typeof ctx.suspend !== 'function' || !('resume' in ctx)) return;
    void (paused ? ctx.suspend() : ctx.resume());
  }
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}
