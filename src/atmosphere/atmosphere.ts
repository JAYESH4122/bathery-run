import * as THREE from 'three';

export type WeatherKind = 'clear' | 'mist' | 'rain';
export type WeatherMode = 'auto' | WeatherKind;

/** Uniforms shared by every material that reacts to the hour or the weather. */
/**
 * Materials that mirror the sky (paint, glass, chrome). The environment hands them a fresh
 * reflection map as the light changes. Roads, walls and ground stay out: they are not mirrors.
 */
export const reflective: THREE.MeshStandardMaterial[] = [];

export const atmo = {
  /** 0 by day, 1 in full night. */
  uNight: { value: 0 },
  /** 0 dry, 1 soaked. Lags the rain: quick to wet, slow to dry. */
  uWet: { value: 0 },
  /** Street lamps and lit windows: comes on at dusk, a little before full night. */
  uLamp: { value: 0 },
  /** 0..1, rain falling now (uWet lingers after it stops). */
  uRain: { value: 0 },
  /** Seconds, for anything that animates with the weather. */
  uTime: { value: 0 },
  /** What a wet road mirrors: the sky near the horizon. */
  uSky: { value: new THREE.Color(0xc4d6d6) },
};

const DEG = Math.PI / 180;
/** The real latitude is 11.66° N; tilted a little further so noon still throws a shadow. */
const TILT = 24 * DEG;
const SOLAR_NOON = 12.3;

const C = (hex: number) => new THREE.Color(hex);
const DAY_ZENITH = C(0x4f93cf), NIGHT_ZENITH = C(0x0a1230);
const DAY_HORIZON = C(0xc4d6d6), NIGHT_HORIZON = C(0x1f2c4e);
const OVERCAST = C(0x8f989e), STORM = C(0x565e66);
const SUN_LOW = C(0xff8f4a), SUN_HIGH = C(0xffe4b4), MOON = C(0x8fa8d8);
const GLOW = C(0xf2925a);
const HEMI_SKY_DAY = C(0xb6d2ff), HEMI_SKY_NIGHT = C(0x2c3f78);
const HEMI_GROUND_DAY = C(0x80714c), HEMI_GROUND_NIGHT = C(0x141c22);
const MIST_DAY = C(0xd8dfdf), MIST_NIGHT = C(0x1c2532);

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const approach = (v: number, to: number, step: number) => v + Math.max(-step, Math.min(step, to - v));

/** Where the sun is at a given hour: unit vector toward it (x east, y up, z south). */
export function sunDirection(hour: number, out = new THREE.Vector3()): THREE.Vector3 {
  const h = (hour - SOLAR_NOON) * 15 * DEG;
  return out.set(-Math.sin(h), Math.cos(TILT) * Math.cos(h), Math.sin(TILT) * Math.cos(h)).normalize();
}

const TARGETS: Record<WeatherKind, { cover: [number, number]; rain: [number, number]; mist: [number, number] }> = {
  clear: { cover: [0.12, 0.45], rain: [0, 0], mist: [0, 0.04] },
  mist: { cover: [0.4, 0.6], rain: [0, 0], mist: [0.55, 0.8] },
  rain: { cover: [1, 1], rain: [0.5, 1], mist: [0.1, 0.22] },
};

/**
 * The hour and the weather, and everything the renderer and the sound need to
 * know about them. No DOM and no scene: `update` just moves the numbers.
 */
export class Atmosphere {
  /** 0..24. */
  hour: number;
  /** Real minutes for a full day. 0 stops the clock. */
  dayMinutes = 24;
  mode: WeatherMode = 'auto';
  /** What the sky is heading for. */
  weather: WeatherKind = 'clear';

  cover = 0.3;
  rain = 0;
  mist = 0;
  wet = 0;
  /** 0..1, lightning. */
  flash = 0;
  /** Called when thunder should be heard: seconds of delay stand in for distance. */
  onThunder: ((delay: number) => void) | null = null;

  // ---- Derived, refreshed by update() ----
  readonly sunDir = new THREE.Vector3();
  /** Toward whichever of sun and moon is lighting the scene. */
  readonly lightDir = new THREE.Vector3();
  readonly lightColor = new THREE.Color();
  lightIntensity = 0;
  readonly zenith = new THREE.Color();
  readonly horizon = new THREE.Color();
  readonly glow = new THREE.Color();
  readonly fogColor = new THREE.Color();
  readonly hemiSky = new THREE.Color();
  readonly hemiGround = new THREE.Color();
  hemiIntensity = 1;
  /** 0 clear air, 1 the thickest mist: how far the fog distances are pulled in. */
  haze = 0;
  day = 1;
  night = 0;
  stars = 0;
  lamps = 0;

  private target = { cover: 0.3, rain: 0, mist: 0 };
  private spell = 0;
  private nextFlash = 20;
  private flashes: number[] = [];
  private seed: number;

  constructor(hour = 8, seed = 7) {
    this.hour = hour;
    this.seed = seed;
    this.setWeather('clear', true);
    this.derive();
  }

  private rnd() {
    // Mulberry32: weather is repeatable for a given seed.
    let t = (this.seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Head for this weather. `now` jumps straight there (for screenshots and the start). */
  setWeather(kind: WeatherKind, now = false) {
    this.weather = kind;
    const t = TARGETS[kind], pick = (r: [number, number]) => r[0] + (r[1] - r[0]) * this.rnd();
    this.target = { cover: pick(t.cover), rain: pick(t.rain), mist: pick(t.mist) };
    this.spell = 150 + this.rnd() * 180;
    if (now) {
      this.cover = this.target.cover;
      this.rain = this.target.rain;
      this.mist = this.target.mist;
      this.wet = this.rain > 0 ? 1 : 0;
      this.derive();
    }
  }

  /** Step the weather the player asked for: auto, clear, mist, rain, round again. */
  cycleMode(): WeatherMode {
    const order: WeatherMode[] = ['auto', 'clear', 'mist', 'rain'];
    this.mode = order[(order.indexOf(this.mode) + 1) % order.length];
    if (this.mode !== 'auto') this.setWeather(this.mode);
    return this.mode;
  }

  /** What follows what, with mist likelier around dawn and after dark. */
  private chooseNext(): WeatherKind {
    const mistTime = this.hour < 8.5 || this.hour > 19.5 ? 2.5 : 1;
    const table: Record<WeatherKind, [WeatherKind, number][]> = {
      clear: [['rain', 0.45], ['mist', 0.2 * mistTime], ['clear', 0.35]],
      rain: [['clear', 0.6], ['mist', 0.25 * mistTime], ['rain', 0.15]],
      mist: [['clear', 0.7], ['rain', 0.3]],
    };
    const options = table[this.weather];
    let r = this.rnd() * options.reduce((s, o) => s + o[1], 0);
    for (const [kind, w] of options) if ((r -= w) <= 0) return kind;
    return 'clear';
  }

  update(dt: number) {
    if (this.dayMinutes > 0) this.hour = (this.hour + (dt * 24) / (this.dayMinutes * 60)) % 24;
    atmo.uTime.value += dt;
    this.spell -= dt;
    if (this.spell <= 0) this.setWeather(this.mode === 'auto' ? this.chooseNext() : this.mode);

    this.cover = approach(this.cover, this.target.cover, dt / 22);
    // Rain waits for the clouds, and stops before they part.
    const rainTo = this.target.rain * smooth(0.65, 0.92, this.cover);
    this.rain = approach(this.rain, rainTo, dt / (rainTo > this.rain ? 14 : 20));
    this.mist = approach(this.mist, this.target.mist, dt / 30);
    this.wet = approach(this.wet, this.rain > 0.05 ? 1 : 0, dt / (this.rain > 0.05 ? 18 : 110));

    // Lightning in heavy rain: a flash or two, thunder a moment later.
    this.flash = Math.max(0, this.flash - dt * 7);
    if (this.rain > 0.6) {
      this.nextFlash -= dt;
      if (this.nextFlash <= 0) {
        this.nextFlash = 14 + this.rnd() * 30;
        this.flashes = this.rnd() < 0.5 ? [0] : [0, 0.14 + this.rnd() * 0.1];
        this.onThunder?.(0.6 + this.rnd() * 3.2);
      }
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i] -= dt;
      if (this.flashes[i] <= 0) {
        this.flash = 1;
        this.flashes.splice(i, 1);
      }
    }
    this.derive();
  }

  /** Light, sky and fog from the hour and the weather. */
  private derive() {
    const e = sunDirection(this.hour, this.sunDir).y;
    const day = (this.day = smooth(-0.2, 0.2, e));
    this.night = 1 - smooth(-0.22, 0.02, e);
    this.lamps = 1 - smooth(-0.04, 0.12, e - this.cover * 0.05 - this.rain * 0.06);
    const twilight = Math.exp(-((e / 0.17) ** 2));
    const dull = Math.max(this.cover, this.mist * 0.7);
    this.stars = this.night * (1 - smooth(0.3, 0.8, dull));

    // Sun above the horizon, moon below; both fade to nothing at it so the swap is never seen.
    if (e > 0) {
      this.lightDir.copy(this.sunDir);
      this.lightColor.copy(SUN_LOW).lerp(SUN_HIGH, smooth(0.02, 0.45, e));
      this.lightIntensity = 2.75 * smooth(0, 0.22, e) * (1 - 0.82 * smooth(0.45, 1, dull));
    } else {
      this.lightDir.set(-this.sunDir.x, Math.max(0.4, -this.sunDir.y), -this.sunDir.z).normalize();
      this.lightColor.copy(MOON);
      this.lightIntensity = 0.55 * smooth(0, -0.16, e) * (1 - 0.7 * dull);
    }

    const grey = OVERCAST.clone().lerp(STORM, this.rain).multiplyScalar(0.12 + 0.88 * day);
    this.zenith.copy(NIGHT_ZENITH).lerp(DAY_ZENITH, day).lerp(grey, smooth(0.5, 1, dull) * 0.9);
    this.horizon.copy(NIGHT_HORIZON).lerp(DAY_HORIZON, day).lerp(grey, smooth(0.4, 1, dull) * 0.85);
    this.glow.copy(GLOW).multiplyScalar(twilight * (1 - 0.8 * dull));
    const mistCol = MIST_NIGHT.clone().lerp(MIST_DAY, day);
    this.fogColor.copy(this.horizon).lerp(GLOW, twilight * 0.22 * (1 - dull)).lerp(mistCol, Math.max(this.mist, this.rain * 0.5));

    this.hemiSky.copy(HEMI_SKY_NIGHT).lerp(HEMI_SKY_DAY, day).lerp(grey, dull * 0.5);
    this.hemiGround.copy(HEMI_GROUND_NIGHT).lerp(HEMI_GROUND_DAY, day);
    // Night is a deep blue you can still drive in, not black.
    this.hemiIntensity = (0.62 + 0.56 * day) * (1 - 0.22 * this.rain) + this.flash * 2.2;

    // Thick mist closes the view to a couple of hundred metres; rain hazes the distance.
    this.haze = Math.max(smooth(0, 0.6, this.mist), this.rain * 0.45);

    atmo.uNight.value = this.night;
    atmo.uWet.value = this.wet;
    atmo.uLamp.value = this.lamps;
    atmo.uRain.value = this.rain;
    atmo.uSky.value.copy(this.horizon).lerp(this.zenith, 0.35);
  }

  /** "6:40 am" */
  get clock(): string {
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
  }
}
