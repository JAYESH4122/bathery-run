/**
 * The music's note choices, with no audio in it: given a mood and a bar number
 * it returns the notes to play. Original and generative; it quotes no song.
 *
 * The scales are five-note modes that run through South Indian music as
 * through much of the world's (the major pentatonic, known in Carnatic music
 * as Mohanam, and a darker one for night and rain), played over a drone.
 */

export type Voice = 'pluck' | 'flute' | 'thom' | 'ta';

export interface Note {
  /** Beats from the start of the bar. */
  at: number;
  /** Beats. */
  dur: number;
  /** MIDI note number (percussion ignores it). */
  midi: number;
  voice: Voice;
  /** 0..1 */
  vel: number;
  /** Slide into the note from this pitch (the ornament that makes it sing). */
  from?: number;
}

export interface Mood {
  /** Semitones above the tonic. */
  scale: number[];
  /** MIDI note of the tonic the drone sits on. */
  tonic: number;
  /** Beats per minute. */
  tempo: number;
  /** 0..1: how full the plucked line is. */
  density: number;
  drums: number;
  flute: number;
}

export const BEATS = 8;
const BRIGHT = [0, 2, 4, 7, 9];
const DUSK = [0, 2, 3, 7, 9];

export interface Scene {
  night: number;
  rain: number;
  /** 0 roaming, 1 on the job, 2 the last minute. */
  urgency: number;
}

/** What the music should be like right now. */
export function moodFor(s: Scene): Mood {
  const dark = s.night > 0.5 || s.rain > 0.5;
  return {
    scale: dark ? DUSK : BRIGHT,
    tonic: 50, // D
    tempo: s.urgency >= 2 ? 112 : s.urgency >= 1 ? 96 : s.night > 0.5 ? 66 : 76,
    density: s.urgency >= 2 ? 0.9 : s.urgency >= 1 ? 0.7 : s.rain > 0.5 ? 0.3 : 0.42,
    drums: s.urgency >= 2 ? 1 : s.urgency >= 1 ? 0.7 : 0,
    flute: s.urgency >= 2 ? 0.35 : s.urgency >= 1 ? 0.5 : 0.8,
  };
}

/** Rhythms for the plucked line: which half-beats sound, from sparse to busy. */
const RHYTHMS: number[][] = [
  [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
  [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0],
  [1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0],
  [1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 0],
  [1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0],
];

export class Composer {
  /** Position on the scale, counted in scale steps from the tonic (5 per octave). */
  private step = 5;
  private phrase: number[] = [];
  private seed: number;

  constructor(seed = 11) {
    this.seed = seed;
  }

  private rnd() {
    let t = (this.seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private midi(mood: Mood, step: number): number {
    const n = mood.scale.length, oct = Math.floor(step / n);
    return mood.tonic + 12 * oct + mood.scale[((step % n) + n) % n];
  }

  /** The notes of one eight-beat bar. Bars alternate: a call, then an answer. */
  bar(index: number, mood: Mood): Note[] {
    const out: Note[] = [];
    const answer = index % 2 === 1;
    const rhythm = RHYTHMS[Math.min(RHYTHMS.length - 1, Math.floor(mood.density * RHYTHMS.length + this.rnd() * 0.8))];

    // The plucked line: mostly steps, the odd leap, drawn back toward the middle of its range.
    const line: number[] = [];
    let last = this.midi(mood, this.step);
    for (let i = 0; i < rhythm.length; i++) {
      if (!rhythm[i]) continue;
      const r = this.rnd();
      let move = r < 0.36 ? 1 : r < 0.72 ? -1 : r < 0.82 ? 2 : r < 0.92 ? -2 : 0;
      if (this.step > 11) move = -Math.abs(move) || -1;
      if (this.step < 3) move = Math.abs(move) || 1;
      this.step += move;
      // An answering bar comes home: its last note is the tonic or the fifth.
      const lastHit = rhythm.indexOf(1, i + 1) === -1;
      if (answer && lastHit) {
        // Scale steps of the tonic (5, 10) and of the fifth (3, 8) within the line's range.
        const homes = this.rnd() < 0.7 ? [5, 10] : [3, 8];
        this.step = Math.abs(this.step - homes[0]) <= Math.abs(this.step - homes[1]) ? homes[0] : homes[1];
      }
      const midi = this.midi(mood, this.step);
      let dur = 0.5;
      for (let k = i + 1; k < rhythm.length && !rhythm[k]; k++) dur += 0.5;
      const strong = i % 4 === 0;
      out.push({ at: i / 2, dur: Math.min(dur, 3), midi, voice: 'pluck', vel: (strong ? 0.8 : 0.55) + this.rnd() * 0.15, from: this.rnd() < 0.3 ? last : undefined });
      line.push(this.step);
      last = midi;
    }
    if (!answer) this.phrase = line;

    // The flute answers in long notes an octave up, following the outline of the call.
    if (answer && this.rnd() < mood.flute && this.phrase.length) {
      const picks = [this.phrase[0], this.phrase[Math.floor(this.phrase.length / 2)], this.phrase[this.phrase.length - 1]];
      const n = mood.scale.length;
      let at = 0.5 + Math.floor(this.rnd() * 2) * 0.5, prev: number | undefined;
      picks.forEach((s, i) => {
        const lastOne = i === picks.length - 1;
        const step = lastOne ? Math.round(s / n) * n : s;
        const midi = this.midi(mood, step + n);
        const dur = lastOne ? 2.5 : 1.5 + Math.floor(this.rnd() * 2) * 0.5;
        if (at + dur <= BEATS) out.push({ at, dur, midi, voice: 'flute', vel: 0.5 + this.rnd() * 0.2, from: prev });
        prev = midi;
        at += dur + (this.rnd() < 0.4 ? 0.5 : 0);
      });
    }

    // Hand drum: a low stroke on one and five, a high one between, ghost strokes when busy.
    if (mood.drums > 0) {
      const v = mood.drums;
      const hit = (at: number, voice: Voice, vel: number) => out.push({ at, dur: 0.25, midi: 0, voice, vel: vel * (0.85 + this.rnd() * 0.15) });
      hit(0, 'thom', 0.9 * v);
      hit(4, 'thom', 0.7 * v);
      hit(2, 'ta', 0.6 * v);
      hit(6, 'ta', 0.6 * v);
      hit(3, 'ta', 0.35 * v);
      if (v > 0.6) hit(5.5, 'thom', 0.45 * v);
      for (const at of [1, 1.5, 3.5, 5, 6.5, 7, 7.5]) if (this.rnd() < v * 0.45) hit(at, 'ta', 0.22 + this.rnd() * 0.15);
      if (answer && v > 0.8) for (const at of [7, 7.25, 7.5, 7.75]) hit(at, 'ta', 0.3 + (at - 7) * 0.4);
    }
    return out.sort((a, b) => a.at - b.at);
  }
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
