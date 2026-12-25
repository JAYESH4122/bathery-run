import type { Line, PayasamRun, Result } from '../mission/payasamRun';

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
  private last = { clock: '', pct: -1, dist: '', late: false, hold: -1 };

  say(lines: Line[]) {
    this.queue = [...lines];
    this.lineTimer = 0;
  }

  objective(text: string) {
    this.objectiveEl.textContent = text;
    this.panel.hidden = !text;
  }

  update(dt: number, mission: PayasamRun, distance: number | null) {
    // People talking: one line at a time.
    this.lineTimer -= dt;
    if (this.lineTimer <= 0) {
      const line = this.queue.shift();
      if (line) {
        this.lineTimer = line.seconds;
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
      this.pot.classList.toggle('warn', slosh > 0.75 && slosh <= 1);
      this.pot.classList.toggle('spill', slosh > 1);
    }
    const hold = Math.round(mission.holdProgress * 50);
    if (hold !== this.last.hold) {
      this.last.hold = hold;
      this.holdEl.style.transform = `scaleX(${hold / 50})`;
    }
  }

  showResult(r: Result, onAgain: () => void, onRoam: () => void) {
    const stars = '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars);
    $('endStars').textContent = stars;
    $('endStars').setAttribute('aria-label', `${r.stars} of 3 stars`);
    $('endTitle').textContent = r.title;
    $('endStory').textContent = r.story;
    const mins = `${Math.floor(r.seconds / 60)}:${String(Math.floor(r.seconds % 60)).padStart(2, '0')}`;
    $('endStats').innerHTML = `
      <dt>Payasam delivered</dt><dd>${r.cargo}%</dd>
      <dt>Time</dt><dd>${mins}${r.late > 0 ? ` (${Math.ceil(r.late)} s late)` : ''}</dd>
      <dt>Fare</dt><dd>₹${r.fare}</dd>
      <dt>Tip</dt><dd>₹${r.tip}</dd>${bestLine(r)}`;
    this.talk.classList.remove('on');
    this.queue = [];
    const screen = $('end');
    screen.hidden = false;
    const again = $<HTMLButtonElement>('endAgain'), roam = $<HTMLButtonElement>('endRoam');
    again.textContent = r.stars === 3 ? 'Run it again from the shop' : 'Try again from the shop';
    const close = (fn: () => void) => () => {
      screen.hidden = true;
      fn();
    };
    again.onclick = close(onAgain);
    roam.onclick = close(onRoam);
    (r.stars > 0 ? roam : again).focus();
  }
}

const BEST_KEY = 'bathery.payasam.best';

/** Remember the best delivery on this device and say how this one compares. */
function bestLine(r: Result): string {
  if (r.stars === 0) return '';
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  let best: { cargo: number; seconds: number } | null = null;
  try {
    best = JSON.parse(localStorage.getItem(BEST_KEY) ?? 'null');
  } catch {
    // Private browsing or a mangled value: carry on without a record.
  }
  const beaten = !best || r.cargo > best.cargo || (r.cargo === best.cargo && r.seconds < best.seconds);
  if (beaten) {
    try {
      localStorage.setItem(BEST_KEY, JSON.stringify({ cargo: r.cargo, seconds: r.seconds }));
    } catch {
      // Not saved; nothing else depends on it.
    }
    return best ? `<dt>Your best</dt><dd>New best!</dd>` : '';
  }
  return `<dt>Your best</dt><dd>${best!.cargo}% in ${clock(best!.seconds)}</dd>`;
}
