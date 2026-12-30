import { atmo } from '../atmosphere/atmosphere';
import * as THREE from 'three';
import { groundTex } from './groundTextures';
import type { Land } from './land';
import type { RoadNetwork, RoadSeg } from './roads';

const CHUNK = 384;
/** Ribbon vertices are at most this far apart along a road, so it follows the gradient. */
const STATION = 4;
/** Draw order after the terrain. Roads don't write depth: later layers paint over earlier ones. */
export const ORDER = { road: 2, paint: 3, skid: 4 };

const ASPHALT = new THREE.Color(0x55575c);
const ASPHALT_MINOR = new THREE.Color(0x66655f);
const DIRT = new THREE.Color(0x9a6642);
const PAINT = new THREE.Color(0xe6e1d0);
/** Shade at the carriageway edge. Kept at 1 so ribbons, junction discs and fillets join without a seam. */
const EDGE_DARK = 1;

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  vert(x: number, y: number, z: number, c: THREE.Color, shade = 1, nx = 0, ny = 1, nz = 0) {
    this.pos.push(x, y, z);
    this.nor.push(nx, ny, nz);
    this.col.push(c.r * shade, c.g * shade, c.b * shade);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  build(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** A road centre line resampled every few metres: position, direction and distance along. */
interface Stations {
  x: Float32Array;
  z: Float32Array;
  /** Unit direction of travel. */
  dx: Float32Array;
  dz: Float32Array;
  /** Mitre scale for offsets at this station (1 on straights). */
  mitre: Float32Array;
  s: Float32Array;
  length: number;
  count: number;
}

function stations(pts: Float32Array): Stations {
  const xs: number[] = [], zs: number[] = [], ss: number[] = [];
  let walked = 0;
  const n = pts.length / 2;
  for (let i = 0; i + 1 < n; i++) {
    const ax = pts[i * 2], az = pts[i * 2 + 1], bx = pts[i * 2 + 2], bz = pts[i * 2 + 3];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 1e-4) continue;
    const steps = Math.max(1, Math.ceil(len / STATION));
    for (let k = xs.length ? 1 : 0; k <= steps; k++) {
      const t = k / steps;
      xs.push(ax + (bx - ax) * t);
      zs.push(az + (bz - az) * t);
      ss.push(walked + len * t);
    }
    walked += len;
  }
  const count = xs.length;
  const dx = new Float32Array(count), dz = new Float32Array(count), mitre = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const p = Math.max(0, i - 1), q = Math.min(count - 1, i + 1);
    let ax = xs[i] - xs[p], az = zs[i] - zs[p], bx = xs[q] - xs[i], bz = zs[q] - zs[i];
    const al = Math.hypot(ax, az), bl = Math.hypot(bx, bz);
    if (al > 1e-6) { ax /= al; az /= al; } else { ax = bx / (bl || 1); az = bz / (bl || 1); }
    if (bl > 1e-6) { bx /= bl; bz /= bl; } else { bx = ax; bz = az; }
    let tx = ax + bx, tz = az + bz;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-4) { tx = ax; tz = az; } else { tx /= tl; tz /= tl; }
    dx[i] = tx;
    dz[i] = tz;
    mitre[i] = 1 / Math.max(0.5, tx * ax + tz * az);
  }
  return { x: Float32Array.from(xs), z: Float32Array.from(zs), dx, dz, mitre, s: Float32Array.from(ss), length: walked, count };
}

export interface RoadMeshes {
  group: THREE.Group;
  triangles: number;
  /** Hide chunks that are past the fade distance. */
  cull(x: number, z: number, maxDist: number): void;
}

/**
 * Road ribbons, junctions, paint and marker posts, draped on the land.
 * `fade` (start, end metres) is shared with the shaders: roads dissolve before the
 * fine terrain they rely on runs out.
 */
export function buildRoadMeshes(net: RoadNetwork, land: Land, fade: { value: THREE.Vector2 }): RoadMeshes {
  const group = new THREE.Group();
  group.name = 'roads';
  const chunks = new Map<string, { road: Builder; paint: Builder; x: number; z: number }>();
  const chunkFor = (x: number, z: number) => {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    const k = `${cx},${cz}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = { road: new Builder(), paint: new Builder(), x: (cx + 0.5) * CHUNK, z: (cz + 0.5) * CHUNK }));
    return c;
  };
  const H = (x: number, z: number) => land.roadSurfaceAt(x, z);

  // Junction radius = widest road meeting there.
  const J = net.junctions.length / 2;
  const jRadius = new Float32Array(J);
  const jRank = new Int8Array(J);
  const jDirt = new Uint8Array(J).fill(1);
  const arms: { seg: RoadSeg; angle: number; dx: number; dz: number }[][] = Array.from({ length: J }, () => []);
  for (const s of net.segs) {
    const n = s.pts.length;
    const ends: [number, number, number][] = [[s.a, s.pts[2] - s.pts[0], s.pts[3] - s.pts[1]], [s.b, s.pts[n - 4] - s.pts[n - 2], s.pts[n - 3] - s.pts[n - 1]]];
    for (const [j, ex, ez] of ends) {
      jRadius[j] = Math.max(jRadius[j], s.halfWidth);
      jRank[j] = Math.max(jRank[j], s.cls.rank);
      if (s.cls.surface === 'asphalt') jDirt[j] = 0;
      const l = Math.hypot(ex, ez) || 1;
      arms[j].push({ seg: s, angle: Math.atan2(ez, ex), dx: ex / l, dz: ez / l });
    }
  }
  /** A road carries through a junction when another arm of the same or higher rank continues it nearly straight. */
  const through = (j: number, s: RoadSeg) => {
    if (net.junctionDegree[j] < 3) return true;
    const me = arms[j].find((a) => a.seg === s)!;
    const top = Math.max(...arms[j].map((a) => a.seg.cls.rank));
    if (s.cls.rank < top) return false;
    return arms[j].some((a) => a.seg !== s && a.seg.cls.rank === s.cls.rank && a.dx * me.dx + a.dz * me.dz < -0.8);
  };

  const colourOf = (s: RoadSeg) => (s.cls.surface === 'dirt' ? DIRT : s.cls.rank >= 6 ? ASPHALT : ASPHALT_MINOR);

  /** A strip between two lateral offsets, from distance `from` to `to` along the road. */
  function strip(b: Builder, st: Stations, o0: number, o1: number, from: number, to: number, c: THREE.Color, lift: number, shade0 = 1, shade1 = 1) {
    if (to - from < 0.5) return;
    let pl = -1, pr = -1;
    const put = (x: number, z: number, dx: number, dz: number, m: number, grade: number) => {
      // Offsets are measured to the left of travel.
      const nx = dz * m, nz = -dx * m;
      const ny = 1 / Math.hypot(1, grade);
      const l = b.vert(x + nx * o0, H(x + nx * o0, z + nz * o0) + lift, z + nz * o0, c, shade0, -dx * grade * ny, ny, -dz * grade * ny);
      const r = b.vert(x + nx * o1, H(x + nx * o1, z + nz * o1) + lift, z + nz * o1, c, shade1, -dx * grade * ny, ny, -dz * grade * ny);
      if (pl >= 0) b.quad(pl, l, r, pr);
      pl = l;
      pr = r;
    };
    for (let i = 0; i < st.count; i++) {
      const s = st.s[i];
      if (s < from - 2 * STATION || (i > 0 && st.s[i - 1] > to)) continue;
      const grade = i + 1 < st.count ? (H(st.x[i + 1], st.z[i + 1]) - H(st.x[i], st.z[i])) / (st.s[i + 1] - s || 1) : 0;
      if (i > 0) {
        const s0 = st.s[i - 1];
        for (const cut of [from, to]) {
          if (cut > s0 && cut < s && cut !== 0 && cut !== st.length) {
            const t = (cut - s0) / (s - s0);
            put(st.x[i - 1] + (st.x[i] - st.x[i - 1]) * t, st.z[i - 1] + (st.z[i] - st.z[i - 1]) * t, st.dx[i], st.dz[i], 1, grade);
          }
        }
      }
      if (s >= from && s <= to) put(st.x[i], st.z[i], st.dx[i], st.dz[i], st.mitre[i], grade);
    }
  }

  // Low-ranked roads first so main roads paint over side-road ends.
  const ordered = [...net.segs].sort((p, q) => p.cls.rank - q.cls.rank);
  const segStations = new Map<RoadSeg, Stations>();
  for (const s of ordered) {
    const st = stations(s.pts);
    segStations.set(s, st);
    const mid = Math.floor(st.count / 2);
    const c = chunkFor(st.x[mid], st.z[mid]);
    const col = colourOf(s);
    const hw = s.halfWidth;
    // Carriageway: skirt, edge, crown, edge, skirt. Slightly darker toward the edges; the
    // skirts drop into the verge so the step down to the ground is never a see-through gap.
    let b = c.road;
    let prev = -1, stripStart = 0;
    let hc = H(st.x[0], st.z[0]);
    for (let i = 0; i < st.count; i++) {
      const x = st.x[i], z = st.z[i];
      const nx = st.dz[i] * st.mitre[i], nz = -st.dx[i] * st.mitre[i];
      const hNext = i + 1 < st.count ? H(st.x[i + 1], st.z[i + 1]) : hc;
      const grade = i + 1 < st.count ? (hNext - hc) / (st.s[i + 1] - st.s[i] || 1) : 0;
      const ny = 1 / Math.hypot(1, grade), gx = -st.dx[i] * grade * ny, gz = -st.dz[i] * grade * ny;
      const hl = H(x + nx * hw, z + nz * hw), hr = H(x - nx * hw, z - nz * hw);
      const emit = () => {
        const first = b.vert(x - nx * (hw + 0.3), hr - 0.3, z - nz * (hw + 0.3), col, 0.55, gx, ny, gz);
        b.vert(x - nx * hw, hr, z - nz * hw, col, EDGE_DARK, gx, ny, gz);
        b.vert(x, hc, z, col, 1, gx, ny, gz);
        b.vert(x + nx * hw, hl, z + nz * hw, col, EDGE_DARK, gx, ny, gz);
        b.vert(x + nx * (hw + 0.3), hl - 0.3, z + nz * (hw + 0.3), col, 0.55, gx, ny, gz);
        return first;
      };
      const first = emit();
      if (prev >= 0) for (let k = 0; k < 4; k++) b.quad(prev + k, first + k, first + k + 1, prev + k + 1);
      prev = first;
      // Long roads are cut into runs so each lands in a nearby chunk and can be culled.
      if (st.s[i] - stripStart > 160 && i + 1 < st.count) {
        b = chunkFor(x, z).road;
        prev = emit();
        stripStart = st.s[i];
      }
      hc = hNext;
    }
  }

  // Junctions: a disc joins the arms, fillets round off the inside corners.
  const jOrder = [...jRadius.keys()].sort((p, q) => jRank[p] - jRank[q]);
  for (const j of jOrder) {
    if (net.junctionDegree[j] < 1) continue;
    const x = net.junctions[j * 2], z = net.junctions[j * 2 + 1];
    const col = jDirt[j] ? DIRT : jRank[j] >= 6 ? ASPHALT : ASPHALT_MINOR;
    const b = chunkFor(x, z).road;
    const r = jRadius[j];
    const centre = b.vert(x, H(x, z), z, col);
    const SIDES = 16;
    let prev = b.vert(x + r, H(x + r, z), z, col, EDGE_DARK);
    for (let i = 1; i <= SIDES; i++) {
      const a = (i / SIDES) * Math.PI * 2;
      const px = x + Math.cos(a) * r, pz = z - Math.sin(a) * r;
      const cur = b.vert(px, H(px, pz), pz, col, EDGE_DARK);
      b.idx.push(centre, prev, cur);
      prev = cur;
    }
    if (arms[j].length < 3) continue;
    const sorted = [...arms[j]].sort((p, q) => p.angle - q.angle);
    for (let i = 0; i < sorted.length; i++) {
      const A = sorted[i], B = sorted[(i + 1) % sorted.length];
      let gap = B.angle - A.angle;
      if (gap <= 0) gap += Math.PI * 2;
      // Only real corners: not a hairpin pair, not arms that are nearly in line.
      if (gap < 0.5 || gap > 2.7) continue;
      // Edge of A on B's side, and edge of B on A's side.
      const ax = -A.dz * A.seg.halfWidth, az = A.dx * A.seg.halfWidth;
      const bx = B.dz * B.seg.halfWidth, bz = -B.dx * B.seg.halfWidth;
      // Where the two edges cross: x + a + A.d * u = x + b + B.d * v.
      const det = A.dx * -B.dz + B.dx * A.dz;
      if (Math.abs(det) < 1e-3) continue;
      const u = ((bx - ax) * -B.dz + B.dx * (bz - az)) / det;
      const cx = x + ax + A.dx * u, cz = z + az + A.dz * u;
      const f = Math.min(5, 1.2 + Math.min(A.seg.halfWidth, B.seg.halfWidth) * 0.9) / Math.tan(gap / 2) * 0.9 + 1.5;
      const p0x = cx + A.dx * f, p0z = cz + A.dz * f, p1x = cx + B.dx * f, p1z = cz + B.dz * f;
      const fc = A.seg.cls.rank >= B.seg.cls.rank ? colourOf(B.seg) : colourOf(A.seg);
      const corner = b.vert(cx, H(cx, cz), cz, fc);
      let last = b.vert(p0x, H(p0x, p0z), p0z, fc, EDGE_DARK);
      const STEPS = 5;
      for (let k = 1; k <= STEPS; k++) {
        const t = k / STEPS;
        // Quadratic curve from one edge to the other, pulled toward the corner.
        const qx = (1 - t) * (1 - t) * p0x + 2 * t * (1 - t) * cx + t * t * p1x;
        const qz = (1 - t) * (1 - t) * p0z + 2 * t * (1 - t) * cz + t * t * p1z;
        const cur = b.vert(qx, H(qx, qz), qz, fc, EDGE_DARK);
        b.idx.push(corner, cur, last, corner, last, cur);
        last = cur;
      }
    }
  }

  // Paint. Lines stop short of a junction unless this road is the one that carries through it.
  for (const s of ordered) {
    if (!s.cls.centreLine && !s.cls.edgeLines) continue;
    const st = segStations.get(s)!;
    /** Paint builder of the chunk around distance `d` along this road. */
    const paintAt = (d: number) => {
      let i = 0;
      while (i + 1 < st.count && st.s[i + 1] < d) i++;
      return chunkFor(st.x[i], st.z[i]).paint;
    };
    const trim = (j: number) => (net.junctionDegree[j] >= 3 && !through(j, s) ? jRadius[j] + 3.5 : 0);
    const from = trim(s.a), to = st.length - trim(s.b);
    if (s.cls.centreLine) {
      // Dashes on a phase measured from the start, so they don't bunch at vertices.
      for (let d = Math.ceil(from / 9) * 9; d + 3 <= to; d += 9) strip(paintAt(d), st, -0.075, 0.075, d, d + 3, PAINT, 0.012);
    }
    if (s.cls.edgeLines) {
      const e = s.halfWidth - 0.3;
      // Edge lines always break at side roads.
      const ef = net.junctionDegree[s.a] >= 3 ? jRadius[s.a] + 3.5 : 0, et = st.length - (net.junctionDegree[s.b] >= 3 ? jRadius[s.b] + 3.5 : 0);
      for (let d = ef; d < et; d += 160) {
        const end = Math.min(et, d + 160);
        strip(paintAt(d), st, -e - 0.06, -e + 0.06, d, end, PAINT, 0.012);
        strip(paintAt(d), st, e - 0.06, e + 0.06, d, end, PAINT, 0.012);
      }
    }
  }

  const patch = (mat: THREE.MeshLambertMaterial, grain: number) => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFade = fade;
      shader.uniforms.uWet = atmo.uWet;
      shader.uniforms.uRain = atmo.uRain;
      shader.uniforms.uRainTime = atmo.uTime;
      shader.uniforms.uSky = atmo.uSky;
      shader.uniforms.uAsphalt = groundTex.uniforms.uAsphalt;
      shader.uniforms.uAsphaltN = groundTex.uniforms.uAsphaltN;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          varying vec3 vWorld; uniform vec2 uFade; uniform float uWet; uniform vec3 uSky; uniform float uRain; uniform float uRainTime;
          uniform sampler2D uAsphalt, uAsphaltN;
          vec3 rSheen; vec3 rBump;
          float rHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float rNoise(vec2 p) {
            vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(rHash(i), rHash(i + vec2(1, 0)), f.x), mix(rHash(i + vec2(0, 1)), rHash(i + vec2(1, 1)), f.x), f.y);
          }`,
        )
        .replace(
          '#include <color_fragment>',
          /* glsl */ `#include <color_fragment>
          float rd = length(vWorld - cameraPosition);
          float rDither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          if (rd > mix(uFade.x, uFade.y, rDither)) discard;
          // Patched, weathered asphalt: coarse blotches plus fine grit up close.
          float rg = (rNoise(vWorld.xz * 0.35) - 0.5) * 0.16 + (rNoise(vWorld.xz * 7.0) - 0.5) * 0.14 * smoothstep(60.0, 6.0, rd);
          diffuseColor.rgb *= 1.0 + rg * ${(grain * 0.5).toFixed(2)};
          {
            // Photographed tarmac: aggregate and cracks close up, broad patching far off.
            float nearW = smoothstep(70.0, 14.0, rd);
            vec2 uvN = vWorld.xz * 0.23;
            vec3 ta = mix(texture2D(uAsphalt, vWorld.xz * 0.037 + 0.2).rgb, texture2D(uAsphalt, uvN).rgb, nearW) / ${groundTex.mean.asphalt};
            diffuseColor.rgb *= mix(vec3(1.0), clamp(ta, 0.0, 2.4), ${(0.4 + grain * 0.5).toFixed(2)});
            rBump = (texture2D(uAsphaltN, uvN).xyz * 2.0 - 1.0) * nearW * ${grain.toFixed(2)};
          }
          // Wet: darker, and at a low angle it mirrors the sky. Puddles gather in the dips and patches.
          float puddle = smoothstep(0.5, 0.68, rNoise(vWorld.xz * 0.16 + 3.0)) * smoothstep(0.55, 1.0, uWet);
          diffuseColor.rgb *= 1.0 - uWet * (0.34 + 0.2 * puddle);
          vec3 rView = normalize(cameraPosition - vWorld);
          float fres = pow(1.0 - clamp(rView.y, 0.0, 1.0), 4.0);
          float ripple = 0.85 + 0.15 * rNoise(vWorld.xz * 9.0);
          // Drops landing: each half-metre cell fires a ring now and then, close to the camera only.
          float rings = 0.0;
          if (uRain > 0.05 && rd < 45.0) {
            vec2 cellP = vWorld.xz * 2.1;
            vec2 cell = floor(cellP);
            float seed = rHash(cell);
            float life = fract(uRainTime * (0.9 + seed * 0.6) + seed * 13.0);
            vec2 c = cell + 0.3 + 0.4 * vec2(rHash(cell + 5.0), rHash(cell + 9.0));
            float r = length(cellP - c);
            float fire = step(1.0 - uRain * 0.75, rHash(cell + floor(uRainTime * (0.9 + seed * 0.6) + seed * 13.0)));
            rings = fire * smoothstep(0.05, 0.0, abs(r - life * 0.42)) * (1.0 - life) * smoothstep(45.0, 20.0, rd);
          }
          rSheen = uSky * uWet * (fres * (0.4 + 0.5 * puddle) + puddle * 0.06) * ripple + uSky * rings * 0.55;`,
        )
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(rBump.x, 0.0, rBump.y, 0.0)).xyz * 0.7);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += rSheen;');
    };
    return mat;
  };
  const common = { vertexColors: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -3 };
  const roadMat = patch(new THREE.MeshLambertMaterial(common), 1);
  const paintMat = patch(new THREE.MeshLambertMaterial({ ...common, polygonOffsetFactor: -2.5, polygonOffsetUnits: -6 }), 0.5);
  let triangles = 0;
  const culled: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  for (const c of chunks.values()) {
    for (const [builder, mat, order] of [[c.road, roadMat, ORDER.road], [c.paint, paintMat, ORDER.paint]] as const) {
      const g = builder.build();
      if (!g) continue;
      const m = new THREE.Mesh(g, mat);
      m.renderOrder = order;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      group.add(m);
      culled.push({ mesh: m, x: c.x, z: c.z });
      triangles += g.index!.count / 3;
    }
  }

  const posts = buildPosts(net, land, jRadius, fade);
  group.add(posts);
  triangles += posts.count * 12;
  return {
    group,
    triangles,
    cull(x, z, maxDist) {
      const reach = maxDist + CHUNK;
      for (const c of culled) c.mesh.visible = Math.abs(c.x - x) < reach && Math.abs(c.z - z) < reach;
    },
  };
}

/** Roadside marker posts on the bigger roads. */
function buildPosts(net: RoadNetwork, land: Land, jRadius: Float32Array, fade: { value: THREE.Vector2 }): THREE.InstancedMesh {
  const spots: number[] = [];
  for (const s of net.segs) {
    if (s.cls.rank < 6) continue;
    const st = stations(s.pts);
    let side = 1;
    const from = jRadius[s.a] + 6, to = st.length - jRadius[s.b] - 6;
    let next = Math.ceil(from / 30) * 30;
    for (let i = 1; i < st.count; i++) {
      while (next <= st.s[i] && next <= to) {
        const t = (next - st.s[i - 1]) / (st.s[i] - st.s[i - 1] || 1);
        const o = (s.halfWidth + 0.9) * side;
        const px = st.x[i - 1] + (st.x[i] - st.x[i - 1]) * t - st.dz[i] * o, pz = st.z[i - 1] + (st.z[i] - st.z[i - 1]) * t + st.dx[i] * o;
        side = -side;
        next += 30;
        // Don't plant a post on another road.
        if (net.edgeAt(px, pz) > 0.5) spots.push(px, land.groundAt(px, pz), pz);
      }
    }
  }
  const geo = new THREE.BoxGeometry(0.14, 0.95, 0.14);
  geo.translate(0, 0.45, 0);
  // White post with a dark band near the top, via vertex colours.
  const colors = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < geo.attributes.position.count; i++) {
    const top = geo.attributes.position.getY(i) > 0.5;
    colors.set(top ? [0.75, 0.16, 0.12] : [0.92, 0.9, 0.84], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFade = fade;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec2 uFade;')
      // Posts sink away with the roads they stand beside.
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvec3 postAt = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;\ntransformed *= 1.0 - smoothstep(uFade.x * 0.8, uFade.x, distance(postAt, cameraPosition));');
  };
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length / 3);
  const m = new THREE.Matrix4();
  for (let i = 0; i < spots.length / 3; i++) {
    m.makeTranslation(spots[i * 3], spots[i * 3 + 1], spots[i * 3 + 2]);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.frustumCulled = false;
  mesh.name = 'posts';
  return mesh;
}
