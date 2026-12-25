/** Polyline helpers shared by the pipeline scripts. Points are [x, z] in local metres. */
export type Pt = [number, number];

/** Douglas-Peucker. */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, az] = pts[s];
    const [bx, bz] = pts[e];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz || 1e-9;
    let worst = -1;
    let worstD = tol * tol;
    for (let i = s + 1; i < e; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - az) * dz) / len2));
      const ex = ax + dx * t - pts[i][0];
      const ez = az + dz * t - pts[i][1];
      const d = ex * ex + ez * ez;
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([s, worst], [worst, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Adds points so no piece is longer than `maxLen`. */
export function densify(pts: Pt[], maxLen: number): Pt[] {
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / maxLen);
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
}

/**
 * Smooths heights along one polyline: each point is pulled toward its measured
 * height and toward its neighbours. `length` is roughly the distance over which
 * a bump in the data is spread out.
 */
export function relax(pts: Pt[], data: number[], length: number, iterations = 300): number[] {
  const h = [...data];
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < pts.length; i++) {
      let num = data[i], den = 1;
      for (const j of [i - 1, i + 1]) {
        if (j < 0 || j >= pts.length) continue;
        const l = Math.max(1, Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]));
        const k = (length * length) / (l * l);
        num += k * h[j];
        den += k;
      }
      h[i] = num / den;
    }
  }
  return h;
}
