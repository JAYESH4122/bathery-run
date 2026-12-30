/**
 * What the player has done, and how they like the game set up: one small
 * record kept in the browser. Pure logic over a storage object, so it can be
 * tested without a browser.
 */

export interface Settings {
  quality: 'auto' | 'low' | 'high';
  reduceMotion: boolean;
  largeText: boolean;
  highContrast: boolean;
  relaxedTimers: boolean;
  slowTalk: boolean;
}

export interface JobRecord { stars: number; cargo: number; seconds: number; runs: number }

export interface SaveData {
  version: 1;
  rupees: number;
  jobs: Record<string, JobRecord>;
  landmarks: string[];
  /** The first-drive prompts have been seen through. */
  tutorial: boolean;
  settings: Settings;
}

export interface Store { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

export const SAVE_KEY = 'bathery.save';

export const RANKS: { stars: number; title: string }[] = [
  { stars: 0, title: 'New driver' },
  { stars: 2, title: 'Stand regular' },
  { stars: 5, title: 'Trusted driver' },
  { stars: 8, title: "Bathery's favourite" },
  { stars: 12, title: 'Pride of Bathery' },
];

export function defaultSettings(reduceMotion = false): Settings {
  return { quality: 'auto', reduceMotion, largeText: false, highContrast: false, relaxedTimers: false, slowTalk: false };
}

const fresh = (reduceMotion: boolean): SaveData => ({ version: 1, rupees: 0, jobs: {}, landmarks: [], tutorial: false, settings: defaultSettings(reduceMotion) });

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** Read a save defensively: anything missing or mangled falls back to its default. */
export function parseSave(text: string | null, reduceMotion = false): SaveData {
  const out = fresh(reduceMotion);
  if (!text) return out;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text);
  } catch {
    return out;
  }
  if (!raw || typeof raw !== 'object' || raw.version !== 1) return out;
  out.rupees = Math.round(num(raw.rupees, 0, 1e9, 0));
  out.tutorial = raw.tutorial === true;
  if (Array.isArray(raw.landmarks)) out.landmarks = [...new Set(raw.landmarks.filter((v): v is string => typeof v === 'string'))].slice(0, 64);
  if (raw.jobs && typeof raw.jobs === 'object') {
    for (const [id, r] of Object.entries(raw.jobs as Record<string, Record<string, unknown>>)) {
      if (!r || typeof r !== 'object' || id.length > 40) continue;
      out.jobs[id] = { stars: Math.round(num(r.stars, 0, 3, 0)), cargo: Math.round(num(r.cargo, 0, 100, 0)), seconds: num(r.seconds, 0, 1e6, 0), runs: Math.round(num(r.runs, 0, 1e6, 1)) };
    }
  }
  const s = raw.settings as Record<string, unknown> | undefined;
  if (s && typeof s === 'object') {
    if (s.quality === 'low' || s.quality === 'high' || s.quality === 'auto') out.settings.quality = s.quality;
    for (const k of ['reduceMotion', 'largeText', 'highContrast', 'relaxedTimers', 'slowTalk'] as const) if (typeof s[k] === 'boolean') out.settings[k] = s[k] as boolean;
  }
  return out;
}

export interface Outcome {
  /** This run beat the saved one for its job. */
  best: boolean;
  /** Stars added to the reputation by this run. */
  gained: number;
  earned: number;
  /** A new rank reached, if any. */
  rank: string | null;
  /** Jobs this run opened up. */
  unlocked: string[];
}

export class Progress {
  data: SaveData;
  /** Set when the browser would not store anything: the game still runs. */
  unsaved = false;

  constructor(private readonly store: Store | null, private readonly catalogue: { id: string; title: string; needs: number }[], reduceMotion = false) {
    let text: string | null = null;
    try {
      text = store?.getItem(SAVE_KEY) ?? null;
    } catch {
      this.unsaved = true;
    }
    this.data = parseSave(text, reduceMotion);
  }

  get settings() {
    return this.data.settings;
  }

  /** Reputation: the best stars on every job, added up. */
  get stars() {
    let n = 0;
    for (const j of this.catalogue) n += this.data.jobs[j.id]?.stars ?? 0;
    return n;
  }
  get maxStars() {
    return this.catalogue.length * 3;
  }
  get rank() {
    return RANKS.filter((r) => r.stars <= this.stars).pop()!.title;
  }
  /** The next rank and how many stars it wants, or null at the top. */
  get nextRank() {
    return RANKS.find((r) => r.stars > this.stars) ?? null;
  }
  /** Has anything been done that a "new game" would throw away? */
  get started() {
    return this.data.tutorial || this.data.rupees > 0 || this.data.landmarks.length > 0 || Object.keys(this.data.jobs).length > 0;
  }

  unlocked(id: string) {
    const job = this.catalogue.find((j) => j.id === id);
    return !!job && this.stars >= job.needs;
  }
  best(id: string): JobRecord | null {
    return this.data.jobs[id] ?? null;
  }

  /** Bank a finished job. */
  record(r: { jobId: string; stars: number; cargo: number; seconds: number; fare: number; tip: number }): Outcome {
    const before = this.stars, rankBefore = this.rank;
    const open = new Set(this.catalogue.filter((j) => this.unlocked(j.id)).map((j) => j.id));
    const old = this.data.jobs[r.jobId];
    const best = r.stars > 0 && (!old || r.stars > old.stars || (r.stars === old.stars && (r.cargo > old.cargo || (r.cargo === old.cargo && r.seconds < old.seconds))));
    this.data.jobs[r.jobId] = best
      ? { stars: r.stars, cargo: r.cargo, seconds: r.seconds, runs: (old?.runs ?? 0) + 1 }
      : { stars: old?.stars ?? 0, cargo: old?.cargo ?? 0, seconds: old?.seconds ?? 0, runs: (old?.runs ?? 0) + 1 };
    const earned = r.fare + r.tip;
    this.data.rupees += earned;
    this.save();
    return {
      best: best && !!old && old.stars > 0,
      gained: this.stars - before,
      earned,
      rank: this.rank !== rankBefore ? this.rank : null,
      unlocked: this.catalogue.filter((j) => this.unlocked(j.id) && !open.has(j.id)).map((j) => j.title),
    };
  }

  /** Note a landmark. True the first time. */
  visit(id: string) {
    if (this.data.landmarks.includes(id)) return false;
    this.data.landmarks.push(id);
    this.save();
    return true;
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]) {
    this.data.settings[key] = value;
    this.save();
  }

  tutorialDone() {
    if (this.data.tutorial) return;
    this.data.tutorial = true;
    this.save();
  }

  /** Forget the jobs, money and discoveries. Settings are kept. */
  reset() {
    const settings = this.data.settings;
    this.data = { ...fresh(false), settings };
    this.save();
  }

  save() {
    try {
      this.store?.setItem(SAVE_KEY, JSON.stringify(this.data));
      this.unsaved = !this.store;
    } catch {
      this.unsaved = true;
    }
  }
}
