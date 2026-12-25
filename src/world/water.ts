import * as THREE from 'three';
import { smoother } from './heightmap';

interface WaterFile {
  attribution: string;
  scale: number;
  kinds: { id: string; width: number; depth: number }[];
  pondDepth: number;
  lines: [number, number[], number[]][];
  ponds: [number, number[]][];
}

export interface WaterLine {
  kind: string;
  halfWidth: number;
  /** x0, z0, x1, z1, ... */
  pts: Float32Array;
  /** Water surface height at each point. */
  ys: Float32Array;
}

export interface Pond {
  /** Water surface height. */
  y: number;
  pts: Float32Array;
  minX: number; minZ: number; maxX: number; maxZ: number;
}

/** Flat channel floor kept beside the water on each side, so the terrain mesh stays under the surface. */
const CHANNEL_MARGIN = 3.5;
const CHANNEL_BLEND = 7;
/** Stream floors sit this far under the water surface: fords, not canals. */
const STREAM_DEPTH = 0.12;
const POND_BANK = 6;
const POND_SHORE = 4;
const POND_LIP = 0.15;
const CELL = 32;

const key = (cx: number, cz: number) => (cx + 512) * 4096 + (cz + 512);

export interface WaterCarve {
  /** 0 in the water, 1 where water has no influence on the ground. */
  t: number;
  /** Ground height to blend toward. */
  y: number;
  /** Depth of water over the ground here (0 when dry). */
  depth: number;
}

/** Streams, rivers and ponds: how they cut the ground, and where the jeep is wading. */
export class Water {
  readonly lines: WaterLine[] = [];
  readonly ponds: Pond[] = [];
  readonly attribution: string;
  private readonly pondDepth: number;
  private readonly grid = new Map<number, number[]>();
  private readonly pondGrid = new Map<number, number[]>();

  constructor(file: WaterFile) {
    this.attribution = file.attribution;
    this.pondDepth = file.pondDepth;
    const s = file.scale;
    for (const [k, p, y] of file.lines) {
      const kind = file.kinds[k];
      this.lines.push({ kind: kind.id, halfWidth: kind.width / 2, pts: Float32Array.from(p, (v) => v * s), ys: Float32Array.from(y, (v) => v * s) });
    }
    this.lines.forEach((l, li) => {
      const pad = l.halfWidth + CHANNEL_MARGIN + CHANNEL_BLEND;
      for (let i = 0; i + 3 < l.pts.length; i += 2) {
        const cx1 = Math.floor((Math.max(l.pts[i], l.pts[i + 2]) + pad) / CELL), cz1 = Math.floor((Math.max(l.pts[i + 1], l.pts[i + 3]) + pad) / CELL);
        for (let cx = Math.floor((Math.min(l.pts[i], l.pts[i + 2]) - pad) / CELL); cx <= cx1; cx++) {
          for (let cz = Math.floor((Math.min(l.pts[i + 1], l.pts[i + 3]) - pad) / CELL); cz <= cz1; cz++) {
            const k = key(cx, cz);
            let list = this.grid.get(k);
            if (!list) this.grid.set(k, (list = []));
            list.push(li, i);
          }
        }
      }
    });
    for (const [y, p] of file.ponds) {
      const pts = Float32Array.from(p, (v) => v * s);
      let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
        minZ = Math.min(minZ, pts[i + 1]); maxZ = Math.max(maxZ, pts[i + 1]);
      }
      const pi = this.ponds.length;
      this.ponds.push({ y: y * s, pts, minX, minZ, maxX, maxZ });
      for (let cx = Math.floor((minX - POND_BANK) / CELL); cx <= Math.floor((maxX + POND_BANK) / CELL); cx++) {
        for (let cz = Math.floor((minZ - POND_BANK) / CELL); cz <= Math.floor((maxZ + POND_BANK) / CELL); cz++) {
          const k = key(cx, cz);
          let list = this.pondGrid.get(k);
          if (!list) this.pondGrid.set(k, (list = []));
          list.push(pi);
        }
      }
    }
  }

  static async load(url: string): Promise<Water> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url}: ${res.status}`);
    return new Water(await res.json());
  }

  /** Signed distance to a pond outline: negative inside. */
  private pondDistance(p: Pond, x: number, z: number) {
    const pts = p.pts, n = pts.length;
    let inside = false, best = Infinity;
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[j], bz = pts[j + 1];
      if (az > z !== bz > z && x < ax + ((z - az) / (bz - az)) * (bx - ax)) inside = !inside;
      const dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9)));
      const ex = x - ax - dx * t, ez = z - az - dz * t;
      const d2 = ex * ex + ez * ez;
      if (d2 < best) best = d2;
    }
    return inside ? -Math.sqrt(best) : Math.sqrt(best);
  }

  /** How water shapes the ground at (x, z). */
  carve(x: number, z: number, out: WaterCarve): WaterCarve {
    out.t = 1;
    out.y = 0;
    out.depth = 0;
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    let wSum = 0, ySum = 0;
    const list = this.grid.get(k);
    if (list) {
      let cur = -1, bestD2 = Infinity, bestY = 0;
      for (let n = 0; n <= list.length; n += 2) {
        const li = n < list.length ? list[n] : -1;
        if (li !== cur) {
          if (cur >= 0) {
            const d = Math.sqrt(bestD2), hw = this.lines[cur].halfWidth;
            const e = d - hw - CHANNEL_MARGIN;
            if (e < CHANNEL_BLEND) {
              const tt = smoother(e / CHANNEL_BLEND);
              if (tt < out.t) out.t = tt;
              const w = ((1 - tt) * (1 - tt)) / ((bestD2 + 0.5) * (bestD2 + 0.5));
              wSum += w;
              ySum += w * (bestY - STREAM_DEPTH);
              if (d < hw) out.depth = Math.max(out.depth, STREAM_DEPTH);
            }
          }
          cur = li;
          bestD2 = Infinity;
          if (li < 0) break;
        }
        const l = this.lines[li];
        const i = list[n + 1];
        const ax = l.pts[i], az = l.pts[i + 1];
        const dx = l.pts[i + 2] - ax, dz = l.pts[i + 3] - az;
        const raw = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9);
        const t = raw < 0 ? 0 : raw > 1 ? 1 : raw;
        const ex = x - ax - dx * t, ez = z - az - dz * t;
        const d2 = ex * ex + ez * ez;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestY = l.ys[i >> 1] + (l.ys[(i >> 1) + 1] - l.ys[i >> 1]) * t;
        }
      }
    }
    const ponds = this.pondGrid.get(k);
    if (ponds) {
      for (const pi of ponds) {
        const p = this.ponds[pi];
        if (x < p.minX - POND_BANK || x > p.maxX + POND_BANK || z < p.minZ - POND_BANK || z > p.maxZ + POND_BANK) continue;
        const sd = this.pondDistance(p, x, z);
        if (sd >= POND_BANK) continue;
        const tt = smoother(sd / POND_BANK);
        if (tt < out.t) out.t = tt;
        // The bed shelves down from a lip just above the water line.
        const drop = (this.pondDepth + POND_LIP) * smoother(-sd / POND_SHORE);
        const bed = p.y + POND_LIP - drop;
        const w = 4 * (1 - tt) * (1 - tt) + 1e-6;
        wSum += w;
        ySum += w * bed;
        out.depth = Math.max(out.depth, p.y - bed);
      }
    }
    if (wSum > 0) out.y = ySum / wSum;
    else out.t = 1;
    return out;
  }

  /** One mesh of every stream ribbon and pond surface inside each chunk of `chunk` metres. */
  buildMeshes(chunk: number, dry: (x: number, z: number) => boolean, fade: { value: THREE.Vector2 }): { group: THREE.Group; material: THREE.ShaderMaterial; triangles: number } {
    const group = new THREE.Group();
    group.name = 'water';
    const chunks = new Map<string, { pos: number[]; uv: number[]; idx: number[] }>();
    const chunkFor = (x: number, z: number) => {
      const k = `${Math.floor(x / chunk)},${Math.floor(z / chunk)}`;
      let c = chunks.get(k);
      if (!c) chunks.set(k, (c = { pos: [], uv: [], idx: [] }));
      return c;
    };
    const STEP = 5;
    type Chunk = ReturnType<typeof chunkFor>;
    for (const l of this.lines) {
      const n = l.pts.length / 2;
      const hw = l.halfWidth + 0.5;
      let along = 0;
      let strip: { c: Chunk; a: number; from: number } | null = null;
      const push = (c: Chunk, x: number, y: number, z: number, nx: number, nz: number, v: number) => {
        const a = c.pos.length / 3;
        c.pos.push(x + nx * hw, y, z + nz * hw, x - nx * hw, y, z - nz * hw);
        c.uv.push(0, v, 1, v);
        return a;
      };
      for (let i = 0; i + 1 < n; i++) {
        const ax = l.pts[i * 2], az = l.pts[i * 2 + 1], bx = l.pts[i * 2 + 2], bz = l.pts[i * 2 + 3];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-3) continue;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        const steps = Math.max(1, Math.ceil(len / STEP));
        for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
          const t = k / steps;
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const y = l.ys[i] + (l.ys[i + 1] - l.ys[i]) * t;
          const at = along + len * t;
          // Under a road the stream is in a culvert: break the ribbon.
          if (dry(x, z)) {
            strip = null;
            continue;
          }
          if (strip) {
            const a = push(strip.c, x, y, z, nx, nz, at / 6);
            strip.c.idx.push(strip.a, a, a + 1, strip.a, a + 1, strip.a + 1);
            strip.a = a;
          }
          // Long streams are cut into strips so each lands in a nearby chunk and can be culled.
          if (!strip || at - strip.from > 150) {
            const c = chunkFor(x, z);
            strip = { c, a: push(c, x, y, z, nx, nz, at / 6), from: at };
          }
        }
        along += len;
      }
    }
    for (const p of this.ponds) {
      const contour: THREE.Vector2[] = [];
      for (let i = 0; i < p.pts.length; i += 2) contour.push(new THREE.Vector2(p.pts[i], p.pts[i + 1]));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      const c = chunkFor((p.minX + p.maxX) / 2, (p.minZ + p.maxZ) / 2);
      const base = c.pos.length / 3;
      for (const v of contour) {
        c.pos.push(v.x, p.y, v.y);
        c.uv.push(0.5, 0);
      }
      // Keep the winding facing up.
      for (const [a, b, d] of tris) {
        const ux = contour[b].x - contour[a].x, uz = contour[b].y - contour[a].y;
        const vx = contour[d].x - contour[a].x, vz = contour[d].y - contour[a].y;
        if (uz * vx - ux * vz > 0) c.idx.push(base + a, base + b, base + d);
        else c.idx.push(base + a, base + d, base + b);
      }
    }

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uFade: fade,
        uSky: { value: new THREE.Color(0xa9c4d8) },
        uDeep: { value: new THREE.Color(0x2f5b52) },
        fogColor: { value: new THREE.Color() },
        fogNear: { value: 1 },
        fogFar: { value: 2 },
      },
      fog: true,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
      vertexShader: /* glsl */ `
        varying vec3 vWorld; varying vec2 vUv; varying float vFogDepth;
        void main() {
          vUv = uv;
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          vec4 mv = viewMatrix * w;
          vFogDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec2 uFade; uniform vec3 uSky; uniform vec3 uDeep;
        uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;
        varying vec3 vWorld; varying vec2 vUv; varying float vFogDepth;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        void main() {
          float d = length(vWorld - cameraPosition);
          float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (d > mix(uFade.x, uFade.y, dither)) discard;
          vec3 view = normalize(cameraPosition - vWorld);
          vec2 p = vWorld.xz * 0.9;
          float r = noise(p + vec2(uTime * 0.35, uTime * 0.22)) * 0.6 + noise(p * 2.7 - vec2(uTime * 0.5, 0.0)) * 0.4;
          float fres = pow(1.0 - clamp(view.y, 0.0, 1.0), 3.0);
          vec3 c = mix(uDeep, uSky, clamp(0.18 + fres * 0.75 + (r - 0.5) * 0.22, 0.0, 1.0));
          // Glints, and a darker edge where a stream meets its bank.
          c += vec3(1.0, 0.96, 0.85) * smoothstep(0.78, 0.9, r) * 0.22;
          c *= mix(0.82, 1.0, smoothstep(0.0, 0.18, min(vUv.x, 1.0 - vUv.x)));
          float fog = smoothstep(fogNear, fogFar, vFogDepth);
          gl_FragColor = vec4(mix(c, fogColor, fog), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    let triangles = 0;
    for (const c of chunks.values()) {
      if (!c.idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(c.pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(c.uv, 2));
      g.setIndex(c.idx);
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, material);
      m.matrixAutoUpdate = false;
      m.renderOrder = 1;
      group.add(m);
      triangles += c.idx.length / 3;
    }
    return { group, material, triangles };
  }
}
