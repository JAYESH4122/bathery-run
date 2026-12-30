import type { Job } from '../mission/jobs';
import type { Line, Result } from '../mission/payasamRun';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Everything the mission puts on screen: objective, clock, payasam, phone and people talking, the ending. */
export class MissionUi {
  private readonly panel = $('job');
  private readonly objectiveEl = $('jobText');
  private readonly distEl = $('jobDist');
  private readonly meters = $('jobMeters');
  private readonly clockEl = $('jobClock');
  private readonly potFill = $('potFill');
  private readonly potPct = $('potPct');
  private readonly pot = $('pot');
  private readonly holdEl = $('jobHold');
  private readonly talk = $('talk');
  private readonly talkWho = $('talkWho');
  private readonly talkText = $('talkText');
  private queue: Line[] = [];
  private lineTimer = 0;
  private last = { clock: '', pct: -1, dist: '', late: false, hold: -1, label: '' };
  /** Spoken lines stay up this many times longer (the slower-dialogue setting). */
  talkScale = 1;

  say(lines: Line[]) {
    this.queue = [...lines];
    this.lineTimer = 0;
  }

  objective(text: string) {
    this.objectiveEl.textContent = text;
    this.panel.hidden = !text;
  }

  update(dt: number, mission: Job, distance: number | null) {
    if (mission.info.cargoLabel !== this.last.label) {
      this.last.label = mission.info.cargoLabel;
      $('potLabel').textContent = mission.info.cargoLabel;
      this.pot.title = `${mission.info.cargoLabel} left`;
    }
    // People talking: one line at a time.
    this.lineTimer -= dt;
    if (this.lineTimer <= 0) {
      const line = this.queue.shift();
      if (line) {
        this.lineTimer = line.seconds * this.talkScale;
        this.talkWho.textContent = line.phone ? `${line.who} · on the phone` : line.who;
        this.talkText.textContent = line.text;
        this.talk.classList.toggle('phone', !!line.phone);
        this.talk.classList.add('on');
      } else this.talk.classList.remove('on');
    }

    const dist = distance === null ? '' : distance >= 950 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance / 10) * 10} m`;
    if (dist !== this.last.dist) this.distEl.textContent = this.last.dist = dist;

    const carrying = mission.carrying;
    if (this.meters.hidden === carrying) this.meters.hidden = !carrying;
    if (carrying) {
      const left = mission.timeLeft, late = left < 0, t = Math.abs(Math.ceil(left));
      const clock = `${late ? '+' : ''}${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      if (clock !== this.last.clock) this.clockEl.textContent = this.last.clock = clock;
      if (late !== this.last.late) this.clockEl.classList.toggle('late', (this.last.late = late));
      this.clockEl.classList.toggle('soon', !late && left < 45);
      const pct = Math.round(mission.cargo.level);
      if (pct !== this.last.pct) {
        this.last.pct = pct;
        this.potPct.textContent = `${pct}%`;
        this.potFill.style.transform = `scaleY(${(pct / 100).toFixed(3)})`;
      }
      // The pot rocks with the payasam and flashes when it is going over the rim.
      const slosh = mission.cargo.slosh;
      this.pot.style.transform = `rotate(${(Math.min(1.3, slosh) * 13 * Math.sign(mission.cargo.sx || 1)).toFixed(1)}deg)`;
      const strain = mission.cargo.strain;
      this.pot.classList.toggle('warn', strain > 0.75 && strain <= 1);
      this.pot.classList.toggle('spill', strain > 1);
    }
    const hold = Math.round(mission.holdProgress * 50);
    if (hold !== this.last.hold) {
      this.last.hold = hold;
      this.holdEl.style.transform = `scaleX(${hold / 50})`;
    }
  }

  /** `news`: what this run earned beyond the fare (a rank, a new job), already worded. */
  showResult(r: Result, news: string[], best: { cargo: number; seconds: number; stars: number } | null, on: { again(): void; roam(): void; jobs(): void }) {
    const stars = '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars);
    $('endKicker').textContent = r.jobTitle;
    $('endStars').textContent = stars;
    $('endStars').setAttribute('aria-label', `${r.stars} of 3 stars`);
    $('endTitle').textContent = r.title;
    $('endStory').textContent = r.story;
    const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const bestLine = best && best.stars > 0 ? `<dt>Your best</dt><dd>${'★'.repeat(best.stars)} ${best.cargo}% in ${clock(best.seconds)}</dd>` : '';
    $('endStats').innerHTML = `
      <dt>${r.cargoLabel}</dt><dd>${r.cargo}%</dd>
      <dt>Time</dt><dd>${clock(r.seconds)}${r.late > 0 ? ` (${Math.ceil(r.late)} s late)` : ''}</dd>
      <dt>Fare</dt><dd>₹${r.fare}</dd>
      <dt>Tip</dt><dd>₹${r.tip}</dd>${bestLine}`;
    const newsEl = $('endNews');
    newsEl.hidden = news.length === 0;
    newsEl.textContent = news.join(' ');
    this.talk.classList.remove('on');
    this.queue = [];
    const screen = $('end');
    screen.hidden = false;
    const again = $<HTMLButtonElement>('endAgain'), roam = $<HTMLButtonElement>('endRoam'), jobs = $<HTMLButtonElement>('endJobs');
    again.textContent = r.stars === 3 ? 'Run it again' : 'Try again from the pickup';
    const close = (fn: () => void) => () => {
      screen.hidden = true;
      fn();
    };
    again.onclick = close(on.again);
    roam.onclick = close(on.roam);
    jobs.onclick = close(on.jobs);
    (r.stars > 0 ? jobs : again).focus();
  }

  /** Stop anyone talking (a job was dropped). */
  hush() {
    this.queue = [];
    this.lineTimer = 0;
    this.talk.classList.remove('on');
  }
}
