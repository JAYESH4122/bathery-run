import type { RoadNetwork, RoadSeg } from './roads';

/** A path over the road network. */
export interface Route {
  /** x0, z0, x1, z1, ... */
  pts: number[];
  length: number;
  /** Segments used, in order. */
  segs: RoadSeg[];
}

interface Link { seg: RoadSeg; index: number; to: number; length: number; forward: boolean }

/** The road network as a graph of junctions, for route-finding and traffic. */
export class RoadGraph {
  /** For each junction, the roads leaving it. */
  readonly links: Link[][] = [];
  readonly lengths: Float32Array;
  private readonly blocked = new Set<number>();

  constructor(readonly roads: RoadNetwork) {
    this.lengths = new Float32Array(roads.segs.length);
    roads.segs.forEach((seg, index) => {
      let len = 0;
      for (let i = 0; i + 3 < seg.pts.length; i += 2) len += Math.hypot(seg.pts[i + 2] - seg.pts[i], seg.pts[i + 3] - seg.pts[i + 1]);
      this.lengths[index] = len;
      (this.links[seg.a] ??= []).push({ seg, index, to: seg.b, length: len, forward: true });
      // One-way streets are driven a -> b only (oneway < 0: b -> a only).
      (this.links[seg.b] ??= []).push({ seg, index, to: seg.a, length: len, forward: false });
    });
  }

  indexOf(seg: RoadSeg) {
    return this.roads.segs.indexOf(seg);
  }
  block(index: number, on = true) {
    if (on) this.blocked.add(index);
    else this.blocked.delete(index);
  }
  isBlocked(index: number) {
    return this.blocked.has(index);
  }
  /** May traffic drive this link in this direction? */
  static allowed(l: { seg: RoadSeg; forward: boolean }) {
    return l.seg.oneway === 0 || (l.seg.oneway > 0) === l.forward;
  }

  /** Distance along `seg` (from its a end) of the point nearest (x, z), and that point. */
  project(seg: RoadSeg, x: number, z: number) {
    let best = Infinity, at = 0, walked = 0, px = seg.pts[0], pz = seg.pts[1];
    for (let i = 0; i + 3 < seg.pts.length; i += 2) {
      const ax = seg.pts[i], az = seg.pts[i + 1], dx = seg.pts[i + 2] - ax, dz = seg.pts[i + 3] - az;
      const l2 = dx * dx + dz * dz, len = Math.sqrt(l2);
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (d < best) {
        best = d;
        at = walked + len * t;
        px = ax + dx * t;
        pz = az + dz * t;
      }
      walked += len;
    }
    return { s: at, x: px, z: pz, dist: best };
  }

  /** Points of `seg` between distances s0 and s1 (either order), appended to `out`. */
  slice(seg: RoadSeg, s0: number, s1: number, out: number[]) {
    const rev = s1 < s0;
    const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    const part: number[] = [];
    let walked = 0;
    for (let i = 0; i + 3 < seg.pts.length; i += 2) {
      const ax = seg.pts[i], az = seg.pts[i + 1], dx = seg.pts[i + 2] - ax, dz = seg.pts[i + 3] - az;
      const len = Math.hypot(dx, dz);
      if (len > 0 && walked + len >= lo && walked <= hi) {
        const t0 = Math.max(0, (lo - walked) / len), t1 = Math.min(1, (hi - walked) / len);
        if (!part.length) part.push(ax + dx * t0, az + dz * t0);
        part.push(ax + dx * t1, az + dz * t1);
      }
      walked += len;
    }
    if (rev) for (let i = part.length - 2; i >= 0; i -= 2) out.push(part[i], part[i + 1]);
    else out.push(...part);
  }

  /**
   * Shortest drivable route between two points, each snapped to its nearest road
   * of at least `minRank`. Blocked segments are avoided. Null if there is no way.
   */
  route(fromX: number, fromZ: number, toX: number, toZ: number, minRank = 0): Route | null {
    const { roads } = this;
    const a = roads.nearest(fromX, fromZ, 1e6, minRank), b = roads.nearest(toX, toZ, 1e6, minRank);
    if (!a || !b) return null;
    const ai = this.indexOf(a.seg), bi = this.indexOf(b.seg);
    const pa = this.project(a.seg, fromX, fromZ), pb = this.project(b.seg, toX, toZ);
    if (ai === bi && !this.blocked.has(ai)) {
      const pts: number[] = [];
      this.slice(a.seg, pa.s, pb.s, pts);
      return { pts, length: Math.abs(pb.s - pa.s), segs: [a.seg] };
    }
    // Dijkstra over junctions, seeded from both ends of the start road.
    const n = this.links.length;
    const dist = new Float64Array(n).fill(Infinity);
    const via = new Int32Array(n).fill(-1), from = new Int32Array(n).fill(-1);
    const heap: [number, number][] = [];
    const push = (d: number, j: number) => {
      heap.push([d, j]);
      for (let i = heap.length - 1; i > 0; ) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ; ) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    if (!this.blocked.has(ai)) {
      dist[a.seg.a] = pa.s;
      dist[a.seg.b] = this.lengths[ai] - pa.s;
      push(dist[a.seg.a], a.seg.a);
      push(dist[a.seg.b], a.seg.b);
    }
    while (heap.length) {
      const [d, j] = pop();
      if (d > dist[j]) continue;
      for (const l of this.links[j] ?? []) {
        if (this.blocked.has(l.index)) continue;
        const nd = d + l.length;
        if (nd < dist[l.to]) {
          dist[l.to] = nd;
          via[l.to] = l.index;
          from[l.to] = j;
          push(nd, l.to);
        }
      }
    }
    if (this.blocked.has(bi)) return null;
    const endA = dist[b.seg.a] + pb.s, endB = dist[b.seg.b] + this.lengths[bi] - pb.s;
    if (!Number.isFinite(Math.min(endA, endB))) return null;
    const viaA = endA <= endB;
    // Walk back from the chosen end of the target road.
    const chain: { seg: RoadSeg; forward: boolean }[] = [];
    let j = viaA ? b.seg.a : b.seg.b;
    while (via[j] >= 0) {
      const seg = roads.segs[via[j]];
      chain.push({ seg, forward: seg.b === j && from[j] === seg.a });
      j = from[j];
    }
    chain.reverse();
    const pts: number[] = [], segs: RoadSeg[] = [a.seg];
    this.slice(a.seg, pa.s, j === a.seg.a ? 0 : this.lengths[ai], pts);
    for (const c of chain) {
      const len = this.lengths[this.indexOf(c.seg)];
      this.slice(c.seg, c.forward ? 0 : len, c.forward ? len : 0, pts);
      segs.push(c.seg);
    }
    this.slice(b.seg, viaA ? 0 : this.lengths[bi], pb.s, pts);
    segs.push(b.seg);
    // Drop repeated points where pieces join.
    const clean: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
      const k = clean.length;
      if (k && Math.hypot(pts[i] - clean[k - 2], pts[i + 1] - clean[k - 1]) < 0.05) continue;
      clean.push(pts[i], pts[i + 1]);
    }
    return { pts: clean, length: Math.min(endA, endB), segs };
  }
}
