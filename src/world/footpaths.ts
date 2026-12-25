import * as THREE from 'three';
import type { Land } from './land';

const INNER = 0.3, OUTER = 1.8, STEP = 5, CHUNK = 384, KERB = 0.09;

/**
 * Paved footpaths along the town's bigger streets: a strip of concrete slabs
 * on each verge, broken at side roads and where a building crowds the kerb.
 * Drawn only; the kerb is too low to matter to a jeep.
 */
export function buildFootpaths(
  land: Land,
  want: (x: number, z: number) => boolean,
  blocked: (x: number, z: number) => boolean,
  fade: { value: THREE.Vector2 },
): { group: THREE.Group; triangles: number; metres: number } {
  const chunks = new Map<string, { pos: number[]; nor: number[]; along: number[] }>();
  let metres = 0;
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[], s0: number, s1: number) => {
    const key = `${Math.floor(a[0] / CHUNK)},${Math.floor(a[2] / CHUNK)}`;
    let ch = chunks.get(key);
    if (!ch) chunks.set(key, (ch = { pos: [], nor: [], along: [] }));
    ch.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) ch.nor.push(...n);
    ch.along.push(s0, s1, s1, s0, s1, s0);
  };
  for (const seg of land.roads.segs) {
    if (seg.cls.surface !== 'asphalt' || seg.cls.rank < 5 || seg.cls.id.endsWith('_link')) continue;
    const p = seg.pts, hw = seg.halfWidth;
    for (const side of [1, -1]) {
      let prev: { in: number[]; out: number[]; s: number } | null = null;
      let walked = 0;
      for (let i = 0; i + 3 < p.length; i += 2) {
        const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        const ux = dx / len, uz = dz / len, steps = Math.max(1, Math.round(len / STEP));
        for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
          const t = k / steps, cx = p[i] + dx * t, cz = p[i + 1] + dz * t;
          // Left of travel is (uz, -ux).
          const at = (off: number) => [cx + uz * off * side, 0, cz - ux * off * side];
          const mid = at(hw + (INNER + OUTER) / 2), a = at(hw + INNER), b = at(hw + OUTER);
          // Our own carriageway is about a metre away; anything nearer is another road's mouth.
          const ok = want(mid[0], mid[2]) && land.roads.edgeAt(mid[0], mid[2]) > (INNER + OUTER) / 2 - 0.2 && !blocked(b[0], b[2]) && land.waterDepthAt(mid[0], mid[2]) <= 0;
          if (!ok) {
            prev = null;
            continue;
          }
          a[1] = land.heightAt(a[0], a[2]) + KERB;
          b[1] = Math.max(land.heightAt(b[0], b[2]), a[1] - 0.25) + KERB;
          const cur = { in: a, out: b, s: walked + len * t };
          if (prev) {
            quad(prev.in, cur.in, cur.out, prev.out, [0, 1, 0], prev.s, cur.s);
            // Kerb face toward the road.
            const drop = (q: number[]) => [q[0], q[1] - KERB - 0.16, q[2]];
            quad(drop(prev.in), drop(cur.in), cur.in, prev.in, [-uz * side, 0, ux * side], prev.s, cur.s);
            metres += cur.s - prev.s;
          }
          prev = cur;
        }
        walked += len;
      }
    }
  }
  const material = new THREE.MeshLambertMaterial({ color: 0xb4b0a4, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFade = fade;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlong;\nvarying float vAlong;\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = aAlong;\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlong;\nvarying vec3 vWorld;\nuniform vec2 uFade;\nfloat fHash(float p) { return fract(sin(p * 91.7) * 43758.5453); }')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float fd = length(vWorld - cameraPosition);
        float fDither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        if (fd > mix(uFade.x, uFade.y, fDither)) discard;
        // Cast slabs: each a slightly different grey, dark joints between, close up only.
        float slab = vAlong / 1.5;
        float joint = smoothstep(0.03, 0.0, abs(fract(slab) - 0.5) - 0.47) * smoothstep(70.0, 15.0, fd);
        diffuseColor.rgb *= (0.9 + 0.16 * fHash(floor(slab + 0.5))) * (1.0 - 0.35 * joint);`,
      );
  };
  const group = new THREE.Group();
  group.name = 'footpaths';
  let triangles = 0;
  for (const ch of chunks.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(ch.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(ch.nor, 3));
    g.setAttribute('aAlong', new THREE.Float32BufferAttribute(ch.along, 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material);
    m.matrixAutoUpdate = false;
    m.receiveShadow = true;
    m.renderOrder = 2;
    group.add(m);
    triangles += ch.pos.length / 9;
  }
  return { group, triangles, metres };
}
