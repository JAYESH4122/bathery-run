import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Land } from '../world/land';

/** The things a mission puts in the world: the "go here" beacon and the tree across the road. */
export class MissionMarkers {
  readonly group = new THREE.Group();
  private readonly beacon = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly beam: THREE.Mesh;
  private tree: THREE.Group | null = null;
  private treeBody: RAPIER.Collider | null = null;
  private time = 0;

  constructor(private readonly land: Land, private readonly rapier: typeof RAPIER, private readonly world: RAPIER.World) {
    this.group.name = 'mission';
    const gold = new THREE.Color(0xffc65c);
    // A soft column of light you can see over the rooftops, and a ring on the ground to stop in.
    const beamGeo = new THREE.CylinderGeometry(1.6, 2.6, 70, 20, 1, true);
    beamGeo.translate(0, 35, 0);
    this.beam = new THREE.Mesh(
      beamGeo,
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { uColour: { value: gold }, uPulse: { value: 0 } },
        vertexShader: 'varying float vH; void main() { vH = position.y / 70.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform vec3 uColour; uniform float uPulse; varying float vH; void main() { float a = pow(1.0 - vH, 2.2) * (0.42 + 0.12 * uPulse); gl_FragColor = vec4(uColour * a, a); }',
      }),
    );
    const ringGeo = new THREE.RingGeometry(7.2, 8.4, 48);
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: gold, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    this.ring.renderOrder = 5;
    this.beam.renderOrder = 6;
    this.beacon.add(this.beam, this.ring);
    this.beacon.visible = false;
    this.group.add(this.beacon);
  }

  target(t: { x: number; z: number } | null) {
    this.beacon.visible = !!t;
    if (t) this.beacon.position.set(t.x, this.land.heightAt(t.x, t.z) + 0.25, t.z);
  }

  update(dt: number) {
    this.time += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 3);
    (this.beam.material as THREE.ShaderMaterial).uniforms.uPulse.value = pulse;
    this.ring.scale.setScalar(1 + pulse * 0.04);
  }

  /** A big tree down across the road at (x, z); (dx, dz) is the road's direction. Null clears it away. */
  fallenTree(t: { x: number; z: number; dx: number; dz: number; halfWidth: number } | null) {
    if (this.tree) {
      this.group.remove(this.tree);
      this.tree.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      this.tree = null;
    }
    if (this.treeBody) {
      this.world.removeCollider(this.treeBody, false);
      this.treeBody = null;
    }
    if (!t) return;
    const length = t.halfWidth * 2 + 9;
    const g = new THREE.Group();
    const bark = new THREE.MeshLambertMaterial({ color: 0x5a4636 });
    const leaf = new THREE.MeshLambertMaterial({ color: 0x3f7a30, flatShading: true });
    const leafDark = new THREE.MeshLambertMaterial({ color: 0x2f5f28, flatShading: true });
    const earth = new THREE.MeshLambertMaterial({ color: 0x7a4a30, flatShading: true });
    // Local x runs along the trunk, roots at -x.
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.55, length, 9), bark);
    trunk.rotation.z = -Math.PI / 2;
    trunk.position.y = 0.62;
    g.add(trunk);
    const roots = new THREE.Mesh(new THREE.IcosahedronGeometry(1.35, 0), earth);
    roots.scale.set(0.45, 1, 1);
    roots.position.set(-length / 2, 0.8, 0);
    g.add(roots);
    // The crown, crushed onto the far verge, with a few limbs over the carriageway.
    const blobs: [number, number, number, number][] = [[0.5, 1.6, 0, 2.6], [0.38, 1.3, 1.9, 2.0], [0.42, 1.2, -1.8, 2.1], [0.3, 1.9, 0.8, 1.6], [0.2, 1.1, -0.9, 1.5]];
    blobs.forEach(([along, y, z, r], i) => {
      const b = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), i % 2 ? leafDark : leaf);
      b.position.set(length * along, y, z);
      b.scale.y = 0.72;
      b.rotation.set(i, i * 2.1, 0);
      g.add(b);
    });
    for (const [along, zr, len] of [[0.05, 0.9, 3.2], [-0.12, -0.8, 2.6], [0.22, -1.1, 3.4]] as const) {
      const limb = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, len, 6), bark);
      limb.position.set(length * along, 0.9 + len * 0.3, Math.sign(zr) * len * 0.3);
      limb.rotation.set(zr, 0, -0.5);
      g.add(limb);
    }
    g.traverse((o) => {
      o.castShadow = true;
    });
    // Across the road, a little askew.
    const angle = Math.atan2(t.dz, t.dx) + Math.PI / 2 + 0.16;
    g.position.set(t.x, this.land.heightAt(t.x, t.z), t.z);
    g.rotation.y = -angle;
    this.group.add(g);
    this.tree = g;
    const half = angle / 2;
    this.treeBody = this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(length / 2 + 2.5, 0.75, 0.7)
        .setTranslation(t.x, g.position.y + 0.7, t.z)
        .setRotation({ x: 0, y: Math.sin(-half), z: 0, w: Math.cos(-half) })
        .setFriction(0.6),
    );
  }
}
