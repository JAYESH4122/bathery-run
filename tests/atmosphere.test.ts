import { describe, expect, it } from 'vitest';
import { Atmosphere, sunDirection } from '../src/atmosphere/atmosphere';
import { BEATS, Composer, moodFor } from '../src/audio/compose';
import { setWetness, SURFACES } from '../src/vehicle/config';

describe('sun and clock', () => {
  it('rises in the east, stands high and to the south at noon, sets in the west', () => {
    const dawn = sunDirection(6.5), noon = sunDirection(12.3), dusk = sunDirection(18);
    expect(dawn.x).toBeGreaterThan(0.8);
    expect(dawn.y).toBeGreaterThan(0);
    expect(noon.y).toBeGreaterThan(0.85);
    expect(noon.z).toBeGreaterThan(0.2);
    expect(dusk.x).toBeLessThan(-0.8);
    expect(sunDirection(0.3).y).toBeLessThan(-0.8);
  });

  it('is day at noon and night at midnight, with lamps to match', () => {
    const noon = new Atmosphere(12.5), night = new Atmosphere(23);
    expect(noon.night).toBe(0);
    expect(noon.lamps).toBe(0);
    expect(noon.lightIntensity).toBeGreaterThan(1.5);
    expect(night.night).toBe(1);
    expect(night.lamps).toBe(1);
    expect(night.stars).toBeGreaterThan(0.5);
    // Night is dim, not black: there is still something to drive by.
    expect(night.hemiIntensity).toBeGreaterThan(0.4);
    expect(night.lightIntensity).toBeGreaterThan(0.1);
    expect(night.lightDir.y).toBeGreaterThan(0.3);
  });

  it('never jumps: light and sky change smoothly through a whole day', () => {
    const air = new Atmosphere(0);
    air.mode = 'clear';
    air.dayMinutes = 4;
    let worstLight = 0, worstSky = 0, prevLight = air.lightIntensity, prevSky = air.zenith.clone();
    for (let t = 0; t < 240; t += 1 / 30) {
      air.update(1 / 30);
      worstLight = Math.max(worstLight, Math.abs(air.lightIntensity - prevLight));
      worstSky = Math.max(worstSky, Math.abs(air.zenith.r - prevSky.r) + Math.abs(air.zenith.g - prevSky.g) + Math.abs(air.zenith.b - prevSky.b));
      prevLight = air.lightIntensity;
      prevSky.copy(air.zenith);
    }
    // At six times normal speed, still no visible step from one frame to the next.
    expect(worstLight).toBeLessThan(0.05);
    expect(worstSky).toBeLessThan(0.03);
    expect(air.hour).toBeCloseTo(0, 0);
  });

  it('reads the hour as a clock', () => {
    expect(new Atmosphere(6.5).clock).toBe('6:30 am');
    expect(new Atmosphere(0.25).clock).toBe('12:15 am');
    expect(new Atmosphere(13).clock).toBe('1:00 pm');
  });
});

describe('weather', () => {
  it('builds cloud before rain, wets the road quickly and dries it slowly', () => {
    const air = new Atmosphere(13);
    air.dayMinutes = 0;
    air.mode = 'rain';
    air.setWeather('rain');
    let rainAt = -1, coverAtRain = 0, wetAt = -1;
    for (let t = 0; t < 120; t += 0.1) {
      air.update(0.1);
      if (rainAt < 0 && air.rain > 0.05) {
        rainAt = t;
        coverAtRain = air.cover;
      }
      if (wetAt < 0 && air.wet > 0.9) wetAt = t;
    }
    expect(coverAtRain).toBeGreaterThan(0.65);
    expect(air.rain).toBeGreaterThan(0.45);
    expect(wetAt).toBeGreaterThan(rainAt);
    expect(wetAt - rainAt).toBeLessThan(30);
    // It rains harder than it shines, and the view closes in.
    expect(air.lightIntensity).toBeLessThan(1);
    expect(air.haze).toBeGreaterThan(0.2);
    air.mode = 'clear';
    air.setWeather('clear');
    let dryAt = -1;
    for (let t = 0; t < 400; t += 0.1) {
      air.update(0.1);
      if (dryAt < 0 && air.wet < 0.1) dryAt = t;
    }
    expect(air.rain).toBe(0);
    expect(dryAt).toBeGreaterThan(60);
  });

  it('left to itself, brings every kind of weather and stays in range', () => {
    const air = new Atmosphere(6, 3);
    const seen = new Set<string>();
    for (let t = 0; t < 3600 * 2; t += 0.5) {
      air.update(0.5);
      seen.add(air.weather);
      for (const v of [air.cover, air.rain, air.mist, air.wet, air.haze, air.night, air.lamps]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
    expect([...seen].sort()).toEqual(['clear', 'mist', 'rain']);
  });

  it('thunders only in heavy rain', () => {
    const air = new Atmosphere(15);
    let claps = 0;
    air.onThunder = () => claps++;
    air.mode = 'clear';
    for (let t = 0; t < 300; t += 0.1) air.update(0.1);
    expect(claps).toBe(0);
    air.mode = 'rain';
    air.setWeather('rain', true);
    air.rain = 1;
    for (let t = 0; t < 120; t += 0.1) {
      air.rain = 1;
      air.update(0.1);
    }
    expect(claps).toBeGreaterThan(1);
  });

  it('takes a tenth of the grip off wet asphalt, and gives it back', () => {
    setWetness(1);
    expect(SURFACES.asphalt.grip).toBeCloseTo(0.9);
    expect(SURFACES.dirt.grip).toBeLessThan(0.7);
    setWetness(0);
    expect(SURFACES.asphalt.grip).toBe(1);
    expect(SURFACES.dirt.grip).toBe(0.8);
  });
});

describe('music', () => {
  const moods = [
    moodFor({ night: 0, rain: 0, urgency: 0 }),
    moodFor({ night: 1, rain: 0, urgency: 0 }),
    moodFor({ night: 0, rain: 0, urgency: 1 }),
    moodFor({ night: 0, rain: 1, urgency: 2 }),
  ];

  it('stays in its scale and inside the bar', () => {
    for (const mood of moods) {
      const c = new Composer(5);
      for (let bar = 0; bar < 64; bar++) {
        for (const n of c.bar(bar, mood)) {
          expect(n.at).toBeGreaterThanOrEqual(0);
          expect(n.at).toBeLessThan(BEATS);
          expect(n.vel).toBeGreaterThan(0);
          expect(n.vel).toBeLessThanOrEqual(1.2);
          if (n.voice === 'pluck' || n.voice === 'flute') {
            expect(mood.scale).toContain((((n.midi - mood.tonic) % 12) + 12) % 12);
            // A comfortable range: nothing growling, nothing shrill.
            expect(n.midi).toBeGreaterThanOrEqual(mood.tonic);
            expect(n.midi).toBeLessThanOrEqual(mood.tonic + 48);
          }
        }
      }
    }
  });

  it('comes home at the end of each answering bar', () => {
    const mood = moods[0], c = new Composer(9);
    let home = 0, answers = 0;
    for (let bar = 0; bar < 80; bar++) {
      const plucks = c.bar(bar, mood).filter((n) => n.voice === 'pluck');
      if (bar % 2 === 0 || !plucks.length) continue;
      answers++;
      const rel = (((plucks[plucks.length - 1].midi - mood.tonic) % 12) + 12) % 12;
      if (rel === 0 || rel === 7) home++;
    }
    expect(home / answers).toBeGreaterThan(0.9);
  });

  it('gets busier and brings the drum in when there is a job on', () => {
    const count = (m: (typeof moods)[number], voices: string[]) => {
      const c = new Composer(2);
      let n = 0;
      for (let bar = 0; bar < 40; bar++) n += c.bar(bar, m).filter((x) => voices.includes(x.voice)).length;
      return n;
    };
    expect(count(moods[0], ['thom', 'ta'])).toBe(0);
    expect(count(moods[2], ['thom', 'ta'])).toBeGreaterThan(150);
    expect(count(moods[3], ['pluck'])).toBeGreaterThan(count(moods[0], ['pluck']) * 1.5);
    expect(moods[3].tempo).toBeGreaterThan(moods[2].tempo);
    expect(moods[1].tempo).toBeLessThan(moods[0].tempo);
  });

  it('is the same tune for the same seed', () => {
    const a = new Composer(4), b = new Composer(4);
    for (let bar = 0; bar < 8; bar++) expect(a.bar(bar, moods[2])).toEqual(b.bar(bar, moods[2]));
  });
});
