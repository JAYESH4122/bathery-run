import type * as THREE from 'three';

/** Rolling frame-time statistics and the F3 overlay. */
export class Perf {
  private readonly frames = new Float32Array(240);
  private n = 0;
  private physicsMs = 0;
  private textTimer = 0;
  visible = false;

  constructor(private readonly el: HTMLElement, private readonly renderer: THREE.WebGLRenderer) {}

  toggle() {
    this.visible = !this.visible;
    this.el.hidden = !this.visible;
  }

  frame(ms: number, physicsMs: number) {
    this.frames[this.n++ % this.frames.length] = ms;
    this.physicsMs += (physicsMs - this.physicsMs) * 0.05;
  }

  stats() {
    const count = Math.min(this.n, this.frames.length);
    const sorted = Array.from(this.frames.subarray(0, count)).sort((a, b) => a - b);
    const sum = sorted.reduce((a, b) => a + b, 0);
    const info = this.renderer.info;
    return {
      frames: this.n,
      avgMs: count ? sum / count : 0,
      p95Ms: sorted[Math.floor(count * 0.95)] ?? 0,
      maxMs: sorted[count - 1] ?? 0,
      physicsMs: this.physicsMs,
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      pixelRatio: this.renderer.getPixelRatio(),
    };
  }

  /** Average of the most recent `n` frames. */
  recentAvg(n: number) {
    const count = Math.min(this.n, n, this.frames.length);
    let sum = 0;
    for (let i = 1; i <= count; i++) sum += this.frames[(this.n - i) % this.frames.length];
    return count ? sum / count : 0;
  }

  update(dt: number) {
    if (!this.visible) return;
    this.textTimer -= dt;
    if (this.textTimer > 0) return;
    this.textTimer = 0.25;
    const s = this.stats();
    this.el.textContent =
      `${(1000 / s.avgMs).toFixed(0).padStart(3)} fps   avg ${s.avgMs.toFixed(1)} ms\n` +
      `p95 ${s.p95Ms.toFixed(1)} ms   max ${s.maxMs.toFixed(1)} ms\n` +
      `physics ${s.physicsMs.toFixed(2)} ms\n` +
      `draws ${s.calls}   tris ${(s.triangles / 1000).toFixed(1)}k\n` +
      `pixel ratio ${s.pixelRatio.toFixed(2)}`;
  }
}
