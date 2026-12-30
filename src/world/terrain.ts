import { atmo } from '../atmosphere/atmosphere';
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { groundTex } from './groundTextures';
import { TERRAIN_CELL, type Land } from './land';
import type { Town } from './town';
import { growTile, treeMaterial, treeUniforms, type Trunk } from './vegetation';

export const TILE = 128;
export const CELL = TERRAIN_CELL;
const N = TILE / CELL;
const FAR_CELL = 32;
const BLOCK = 1024;
const SUBS = BLOCK / TILE;
const FAR_PER_TILE = TILE / FAR_CELL;
const SKIRT = 4;
const WIRE_RANGE = 340;

export interface TerrainOptions {
  /** Near tiles are kept within this distance of the player. */
  radius: number;
  /** Trees grow within this distance. */
  treeRadius: number;
  /** 1 = full vegetation density. */
  treeDensity: number;
  /** The town to grow on each tile, with the materials to draw it. */
  town?: { source: Town; material: THREE.Material; wires: THREE.Material };
}

interface Tile {
  tx: number;
  tz: number;
  mesh: THREE.Mesh;
  /** (N+1) x (N+1) ground heights, row = z. */
  heights: Float32Array;
  trees: THREE.Mesh | null;
  treesBuilt: boolean;
  trunks: Trunk[];
  colliders: RAPIER.Collider[];
  town: THREE.Mesh | null;
  wires: THREE.LineSegments | null;
  townSolid: { vertices: Float32Array; indices: Uint32Array } | null;
  townTriangles: number;
  buildings: number;
}

interface Block {
  mesh: THREE.Mesh;
  bx: number;
  bz: number;
  dirty: boolean;
}

const tkey = (tx: number, tz: number) => (tx + 4096) * 8192 + (tz + 4096);

/** Shared ground material: vertex colours plus a little procedural grain so speed is readable up close. */
export function groundMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeFade = treeUniforms.uTreeFade;
    shader.uniforms.uWet = atmo.uWet;
    Object.assign(shader.uniforms, groundTex.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPaddy;\nvarying vec3 vWorld;\nvarying float vPaddy;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;\nvPaddy = aPaddy;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vWorld;
        varying float vPaddy;
        uniform vec2 uTreeFade;
        uniform float uWet;
        uniform sampler2D uGrass, uTurf, uLaterite, uGrassN, uLateriteN;
        vec3 gBump;
        float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float gNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float gd = length(vWorld - cameraPosition);
        float grain = (gNoise(vWorld.xz * 1.7) - 0.5) * smoothstep(90.0, 8.0, gd) + (gNoise(vWorld.xz * 0.23) - 0.5) * smoothstep(500.0, 40.0, gd);
        diffuseColor.rgb *= 1.0 + grain * 0.1;
        {
          // Real surfaces: photographed grass and red soil, fine up close and broad far off so the repeat never shows.
          vec2 uvN = vWorld.xz * 0.27, uvF = vWorld.xz * 0.041 + 0.37;
          float nearW = smoothstep(75.0, 16.0, gd);
          float red = (diffuseColor.r - diffuseColor.g) / max(diffuseColor.r + diffuseColor.g, 0.001);
          float soil = smoothstep(0.03, 0.2, red);
          float gMix = smoothstep(0.3, 0.7, gNoise(vWorld.xz * 0.045 + 11.0));
          vec3 dG = mix(texture2D(uGrass, uvF).rgb, texture2D(uGrass, uvN).rgb, nearW) / ${groundTex.mean.grass};
          vec3 dT = mix(texture2D(uTurf, uvF * 1.31).rgb, texture2D(uTurf, uvN * 1.17).rgb, nearW) / ${groundTex.mean.turf};
          vec3 tL = mix(texture2D(uLaterite, uvF * 1.7).rgb, texture2D(uLaterite, uvN * 0.8).rgb, nearW);
          vec3 green = diffuseColor.rgb * clamp(mix(dG, dT, gMix), 0.0, 2.6);
          // Soil takes half its colour from the photograph: real laterite is a deeper red than paint.
          vec3 earth = mix(diffuseColor.rgb * clamp(tL / ${groundTex.mean.laterite}, 0.0, 2.6), tL * 2.6, 0.5);
          diffuseColor.rgb = mix(green, earth, soil);
          vec3 nG = texture2D(uGrassN, uvN).xyz * 2.0 - 1.0, nL = texture2D(uLateriteN, uvN * 0.8).xyz * 2.0 - 1.0;
          gBump = mix(nG, nL, soil) * nearW;
        }
        // Past the distance where real trees are drawn, dapple the ground so hills still read as wooded.
        float canopy = smoothstep(uTreeFade.x * 0.85, uTreeFade.y * 1.25, gd) * (1.0 - smoothstep(0.1, 0.6, vPaddy));
        float blot = gNoise(vWorld.xz * 0.085) * 0.6 + gNoise(vWorld.xz * 0.21 + 7.0) * 0.4 * smoothstep(1800.0, 500.0, gd);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.5, 0.7, 0.46), canopy * smoothstep(0.3, 0.55, blot) * 0.85);
        if (vPaddy > 0.02) {
          // Paddy: a patchwork of plots, each its own green, some flooded, split by earth bunds.
          vec2 q = mat2(0.8, -0.6, 0.6, 0.8) * vWorld.xz / vec2(31.0, 19.0);
          vec2 cell = floor(q), f = fract(q);
          float plot = gHash(cell);
          float toBund = min(min(f.x, 1.0 - f.x) * 31.0, min(f.y, 1.0 - f.y) * 19.0);
          float bund = 1.0 - smoothstep(0.45, 1.0, toBund);
          vec3 crop = mix(vec3(0.34, 0.55, 0.16), vec3(0.55, 0.66, 0.22), plot);
          crop = mix(crop, vec3(0.36, 0.47, 0.42), step(0.82, plot) * 0.8);
          // Planting rows, close up only.
          crop *= 1.0 + sin(f.y * 19.0 * 9.0) * 0.07 * smoothstep(70.0, 10.0, gd);
          vec3 field = mix(crop, vec3(0.42, 0.33, 0.2), bund * smoothstep(900.0, 250.0, gd));
          diffuseColor.rgb = mix(diffuseColor.rgb, field * (1.0 + grain * 0.15), smoothstep(0.1, 0.6, vPaddy));
        }
        // Rain darkens earth and deepens the greens.
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.7, 0.78, 0.72), uWet);`,
      )
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(gBump.x, 0.0, gBump.y, 0.0)).xyz * 0.85);');
  };
  return mat;
}

/**
 * The ground. A ring of fine tiles follows the player (mesh, physics collider,
 * trees); beyond it the whole map is drawn coarsely so the hills are always there.
 */
export class Terrain {
  readonly group = new THREE.Group();
  private readonly tiles = new Map<number, Tile>();
  private readonly blocks = new Map<number, Block>();
  private readonly material = groundMaterial();
  private readonly tileIndex: Uint16Array | Uint32Array;
  private readonly colour = new THREE.Color();
  private readonly minTx: number; private readonly maxTx: number;
  private readonly minTz: number; private readonly maxTz: number;
  /** Milliseconds spent building in the most recent `update`, and the worst seen. */
  lastBuildMs = 0;
  worstBuildMs = 0;
  treeTriangles = 0;
  townTriangles = 0;
  buildings = 0;

  constructor(
    private readonly land: Land,
    private readonly rapier: typeof RAPIER,
    private readonly world: RAPIER.World,
    readonly opts: TerrainOptions,
  ) {
    this.group.name = 'terrain';
    const b = land.base.bounds;
    this.minTx = Math.ceil(b.minX / BLOCK) * SUBS;
    this.maxTx = Math.floor(b.maxX / BLOCK) * SUBS - 1;
    this.minTz = Math.ceil(b.minZ / BLOCK) * SUBS;
    this.maxTz = Math.floor(b.maxZ / BLOCK) * SUBS - 1;

    // One index buffer for every near tile: the grid, then a skirt around the rim.
    const idx: number[] = [];
    const W = N + 1;
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const a = r * W + c, b2 = a + 1, d = a + W, e = d + 1;
        // Split along the (c+1, r) - (c, r+1) diagonal: the same one Rapier's heightfield uses,
        // so the drawn ground and the collided ground are the same triangles.
        idx.push(a, d, b2, b2, d, e);
      }
    }
    const rim = this.rimOrder();
    const first = W * W;
    for (let i = 0; i < rim.length; i++) {
      const a = rim[i], b2 = rim[(i + 1) % rim.length];
      const sa = first + i, sb = first + ((i + 1) % rim.length);
      idx.push(a, b2, sb, a, sb, sa);
    }
    this.tileIndex = new Uint16Array(idx);
    this.buildFar();
  }

  /** Rim vertex indices, clockwise seen from above, so skirt faces point outward. */
  private rimOrder(): number[] {
    const W = N + 1;
    const rim: number[] = [];
    for (let c = 0; c < N; c++) rim.push(c);
    for (let r = 0; r < N; r++) rim.push(r * W + N);
    for (let c = N; c > 0; c--) rim.push(N * W + c);
    for (let r = N; r > 0; r--) rim.push(r * W);
    return rim;
  }

  // ------------------------------------------------------------------ far
  private buildFar() {
    const land = this.land;
    const W = BLOCK / FAR_CELL + 1;
    for (let bx = this.minTx / SUBS; bx <= (this.maxTx + 1) / SUBS - 1; bx++) {
      for (let bz = this.minTz / SUBS; bz <= (this.maxTz + 1) / SUBS - 1; bz++) {
        const pos = new Float32Array(W * W * 3), nor = new Float32Array(W * W * 3), col = new Float32Array(W * W * 3);
        const paddy = new Float32Array(W * W);
        const ox = bx * BLOCK, oz = bz * BLOCK;
        for (let r = 0; r < W; r++) {
          for (let c = 0; c < W; c++) {
            const x = ox + c * FAR_CELL, z = oz + r * FAR_CELL;
            const h = land.base.sample(x, z);
            const gx = (land.base.sample(x + 16, z) - land.base.sample(x - 16, z)) / 32;
            const gz = (land.base.sample(x, z + 16) - land.base.sample(x, z - 16)) / 32;
            const i = (r * W + c) * 3;
            pos[i] = c * FAR_CELL;
            pos[i + 1] = h;
            pos[i + 2] = r * FAR_CELL;
            const l = Math.hypot(gx, 1, gz);
            nor[i] = -gx / l;
            nor[i + 1] = 1 / l;
            nor[i + 2] = -gz / l;
            land.colourAt(x, z, Math.hypot(gx, gz), 1e9, 1, this.colour);
            paddy[r * W + c] = land.paddyAt(x, z);
            // Far ground is seen through canopy we don't draw: darken it a touch to match.
            col[i] = this.colour.r * 0.9;
            col[i + 1] = this.colour.g * 0.92;
            col[i + 2] = this.colour.b * 0.88;
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.setAttribute('aPaddy', new THREE.BufferAttribute(paddy, 1));
        g.setIndex(new THREE.BufferAttribute(new Uint16Array((W - 1) * (W - 1) * 6), 1));
        g.computeBoundingSphere();
        const mesh = new THREE.Mesh(g, this.material);
        mesh.position.set(ox, 0, oz);
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.receiveShadow = false;
        this.group.add(mesh);
        const block: Block = { mesh, bx, bz, dirty: true };
        this.blocks.set(tkey(bx, bz), block);
        this.reindex(block);
      }
    }
  }

  /** Rebuild a far block's triangles, leaving out the squares a near tile covers. */
  private reindex(block: Block) {
    const W = BLOCK / FAR_CELL + 1;
    const index = block.mesh.geometry.index!;
    const arr = index.array as Uint16Array;
    let o = 0;
    for (let sz = 0; sz < SUBS; sz++) {
      for (let sx = 0; sx < SUBS; sx++) {
        if (this.tiles.has(tkey(block.bx * SUBS + sx, block.bz * SUBS + sz))) continue;
        for (let r = sz * FAR_PER_TILE; r < (sz + 1) * FAR_PER_TILE; r++) {
          for (let c = sx * FAR_PER_TILE; c < (sx + 1) * FAR_PER_TILE; c++) {
            const a = r * W + c;
            arr[o++] = a; arr[o++] = a + W; arr[o++] = a + W + 1;
            arr[o++] = a; arr[o++] = a + W + 1; arr[o++] = a + 1;
          }
        }
      }
    }
    index.needsUpdate = true;
    block.mesh.geometry.setDrawRange(0, o);
    block.mesh.visible = o > 0;
    block.dirty = false;
  }

  private markBlock(tx: number, tz: number) {
    const b = this.blocks.get(tkey(Math.floor(tx / SUBS), Math.floor(tz / SUBS)));
    if (b) b.dirty = true;
  }

  // ------------------------------------------------------------------ near
  private buildTile(tx: number, tz: number): Tile {
    const land = this.land;
    const W = N + 1, A = N + 3;
    const ox = tx * TILE, oz = tz * TILE;
    // Heights with a one-cell apron, so normals match across tile edges.
    const apron = new Float32Array(A * A);
    const edge = new Float32Array(W * W), wet = new Float32Array(W * W);
    for (let r = -1; r <= N + 1; r++) {
      for (let c = -1; c <= N + 1; c++) {
        apron[(r + 1) * A + c + 1] = land.groundAt(ox + c * CELL, oz + r * CELL, CELL);
        if (r >= 0 && c >= 0 && r <= N && c <= N) {
          edge[r * W + c] = land.lastRoadEdge;
          wet[r * W + c] = land.lastWaterT;
        }
      }
    }
    const rim = this.rimOrder();
    const count = W * W + rim.length;
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
    const paddy = new Float32Array(count);
    const heights = new Float32Array(W * W);
    for (let r = 0; r <= N; r++) {
      for (let c = 0; c <= N; c++) {
        const a = (r + 1) * A + c + 1;
        const h = apron[a];
        const gx = (apron[a + 1] - apron[a - 1]) / (2 * CELL), gz = (apron[a + A] - apron[a - A]) / (2 * CELL);
        const i = r * W + c;
        heights[i] = h;
        pos[i * 3] = c * CELL;
        pos[i * 3 + 1] = h;
        pos[i * 3 + 2] = r * CELL;
        const l = Math.hypot(gx, 1, gz);
        nor[i * 3] = -gx / l;
        nor[i * 3 + 1] = 1 / l;
        nor[i * 3 + 2] = -gz / l;
        land.colourAt(ox + c * CELL, oz + r * CELL, Math.hypot(gx, gz), edge[i], wet[i], this.colour);
        col[i * 3] = this.colour.r;
        col[i * 3 + 1] = this.colour.g;
        col[i * 3 + 2] = this.colour.b;
        // No paddy on a road verge.
        paddy[i] = edge[i] < 3 ? 0 : land.paddyAt(ox + c * CELL, oz + r * CELL);
      }
    }
    rim.forEach((src, k) => {
      paddy[W * W + k] = paddy[src];
      const i = W * W + k;
      pos[i * 3] = pos[src * 3];
      pos[i * 3 + 1] = pos[src * 3 + 1] - SKIRT;
      pos[i * 3 + 2] = pos[src * 3 + 2];
      nor.copyWithin(i * 3, src * 3, src * 3 + 3);
      col.copyWithin(i * 3, src * 3, src * 3 + 3);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aPaddy', new THREE.BufferAttribute(paddy, 1));
    g.setIndex(new THREE.BufferAttribute(this.tileIndex, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.position.set(ox, 0, oz);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.receiveShadow = true;
    this.group.add(mesh);
    const tile: Tile = { tx, tz, mesh, heights, trees: null, treesBuilt: false, trunks: [], colliders: [], town: null, wires: null, townSolid: null, townTriangles: 0, buildings: 0 };
    const town = this.opts.town;
    const grown = town?.source.buildTile(tx, tz);
    if (town && grown) {
      const place = <T extends THREE.Object3D>(o: T) => {
        o.position.set(ox, 0, oz);
        o.matrixAutoUpdate = false;
        o.updateMatrix();
        this.group.add(o);
        return o;
      };
      tile.town = place(new THREE.Mesh(grown.geometry, town.material));
      tile.town.castShadow = true;
      tile.town.receiveShadow = true;
      if (grown.wires) {
        tile.wires = place(new THREE.LineSegments(grown.wires, town.wires));
        tile.wires.visible = false;
      }
      tile.townSolid = grown.solid;
      tile.townTriangles = grown.triangles;
      tile.buildings = grown.buildings;
      this.townTriangles += grown.triangles;
      this.buildings += grown.buildings;
    }
    this.tiles.set(tkey(tx, tz), tile);
    this.markBlock(tx, tz);
    return tile;
  }

  private growTrees(tile: Tile) {
    tile.treesBuilt = true;
    const grown = growTile(this.land, tile.tx, tile.tz, TILE, this.opts.treeDensity);
    if (!grown) return;
    const mesh = new THREE.Mesh(grown.geometry, treeMaterial());
    mesh.position.set(tile.tx * TILE, 0, tile.tz * TILE);
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    mesh.castShadow = true;
    this.group.add(mesh);
    tile.trees = mesh;
    tile.trunks = grown.trunks;
    this.treeTriangles += grown.triangles;
    if (tile.colliders.length) this.addTrunkColliders(tile);
  }

  private dropTile(tile: Tile) {
    this.group.remove(tile.mesh);
    tile.mesh.geometry.dispose();
    if (tile.trees) {
      this.group.remove(tile.trees);
      this.treeTriangles -= tile.trees.geometry.attributes.position.count / 3;
      tile.trees.geometry.dispose();
    }
    if (tile.town) {
      this.group.remove(tile.town);
      tile.town.geometry.dispose();
      this.townTriangles -= tile.townTriangles;
      this.buildings -= tile.buildings;
    }
    if (tile.wires) {
      this.group.remove(tile.wires);
      tile.wires.geometry.dispose();
    }
    this.setSolid(tile, false);
    this.tiles.delete(tkey(tile.tx, tile.tz));
    this.markBlock(tile.tx, tile.tz);
  }

  private addTrunkColliders(tile: Tile) {
    for (const [x, y, z, r, h] of tile.trunks) {
      tile.colliders.push(this.world.createCollider(this.rapier.ColliderDesc.cylinder(h / 2 + 0.5, r).setTranslation(x, y + h / 2, z).setFriction(0.3).setRestitution(0.05)));
    }
  }

  private setSolid(tile: Tile, solid: boolean) {
    if (solid === tile.colliders.length > 0) return;
    if (!solid) {
      for (const c of tile.colliders) this.world.removeCollider(c, false);
      tile.colliders = [];
      return;
    }
    // Rapier wants the matrix column by column, with rows running along z.
    const W = N + 1;
    const m = new Float32Array(W * W);
    for (let r = 0; r < W; r++) for (let c = 0; c < W; c++) m[c * W + r] = tile.heights[r * W + c];
    const desc = this.rapier.ColliderDesc.heightfield(N, N, m, { x: TILE, y: 1, z: TILE })
      .setTranslation(tile.tx * TILE + TILE / 2, 0, tile.tz * TILE + TILE / 2)
      .setFriction(0.6);
    tile.colliders.push(this.world.createCollider(desc));
    if (tile.townSolid) {
      // Walls, poles and shelters: one triangle mesh per tile.
      const walls = this.rapier.ColliderDesc.trimesh(tile.townSolid.vertices, tile.townSolid.indices)
        .setTranslation(tile.tx * TILE, 0, tile.tz * TILE)
        .setFriction(0.35)
        .setRestitution(0.05);
      tile.colliders.push(this.world.createCollider(walls));
    }
    this.addTrunkColliders(tile);
  }

  private inRange(tx: number, tz: number) {
    return tx >= this.minTx && tx <= this.maxTx && tz >= this.minTz && tz <= this.maxTz;
  }

  /** Make sure the ground right under (x, z) exists and is solid, now. Used when the jeep is placed. */
  ensure(x: number, z: number) {
    const cx = Math.floor(x / TILE), cz = Math.floor(z / TILE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (!this.inRange(cx + dx, cz + dz)) continue;
        const tile = this.tiles.get(tkey(cx + dx, cz + dz)) ?? this.buildTile(cx + dx, cz + dz);
        this.setSolid(tile, true);
      }
    }
  }

  /**
   * Stream tiles around the player. Builds at most `budgetMs` worth of new ground per call
   * (always at least one tile), nearest first.
   */
  update(x: number, z: number, budgetMs: number) {
    const t0 = performance.now();
    const { radius, treeRadius } = this.opts;
    const cx = Math.floor(x / TILE), cz = Math.floor(z / TILE);
    const reach = Math.ceil(radius / TILE) + 1;
    const half = TILE / 2;

    // Drop what has fallen well behind.
    for (const tile of this.tiles.values()) {
      const d = Math.hypot(tile.tx * TILE + half - x, tile.tz * TILE + half - z);
      if (d > radius + TILE * 1.5) this.dropTile(tile);
      else {
        this.setSolid(tile, Math.abs(tile.tx - cx) <= 1 && Math.abs(tile.tz - cz) <= 1);
        // Wires are hairlines: past a few hundred metres they are not worth a draw call each.
        if (tile.wires) tile.wires.visible = d < WIRE_RANGE;
      }
    }

    // Queue what is missing, nearest first.
    const todo: [number, number, number, boolean][] = [];
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dz = -reach; dz <= reach; dz++) {
        const tx = cx + dx, tz = cz + dz;
        if (!this.inRange(tx, tz)) continue;
        const d = Math.hypot(tx * TILE + half - x, tz * TILE + half - z);
        if (d > radius) continue;
        const tile = this.tiles.get(tkey(tx, tz));
        const wantsTrees = d < treeRadius + TILE * 0.75;
        if (!tile) todo.push([d, tx, tz, false]);
        else if (wantsTrees && !tile.treesBuilt) todo.push([d + 60, tx, tz, true]);
      }
    }
    todo.sort((a, b) => a[0] - b[0]);
    let built = 0;
    for (const [d, tx, tz, treesOnly] of todo) {
      if (built > 0 && performance.now() - t0 > budgetMs) break;
      if (treesOnly) this.growTrees(this.tiles.get(tkey(tx, tz))!);
      else {
        const tile = this.buildTile(tx, tz);
        if (Math.abs(tx - cx) <= 1 && Math.abs(tz - cz) <= 1) this.setSolid(tile, true);
        if (d < treeRadius + TILE * 0.75) this.growTrees(tile);
      }
      built++;
    }
    for (const b of this.blocks.values()) if (b.dirty) this.reindex(b);
    this.lastBuildMs = built ? performance.now() - t0 : 0;
    if (built) this.worstBuildMs = Math.max(this.worstBuildMs, this.lastBuildMs);
    return todo.length - built;
  }

  get tileCount() {
    return this.tiles.size;
  }
}
