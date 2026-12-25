import { reflective } from '../atmosphere/atmosphere';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Vehicle } from './vehicle';

/** Collapse a group of static meshes into one mesh per material (far fewer draw calls). */
function mergeByMaterial(group: THREE.Group): THREE.Group {
  group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; shadow: boolean }>();
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const mat = m.material as THREE.Material;
    let b = buckets.get(mat);
    if (!b) buckets.set(mat, (b = { geos: [], shadow: false }));
    // Nothing on the jeep is textured, and mixed sources disagree about having uvs.
    g.deleteAttribute('uv');
    b.geos.push(g.index ? g.toNonIndexed() : g);
    b.shadow ||= m.castShadow;
    m.geometry.dispose();
  });
  const out = new THREE.Group();
  for (const [mat, b] of buckets) {
    const mesh = new THREE.Mesh(mergeGeometries(b.geos), mat);
    mesh.castShadow = b.shadow;
    out.add(mesh);
  }
  return out;
}

/**
 * A generic open hill jeep built from primitives: placeholder art, but with the
 * right silhouette and moving parts so weight transfer and steering read clearly.
 * Local axes match the physics body: +x right, +y up, -z forward.
 */
export class JeepModel {
  readonly root = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly steerPivots: THREE.Group[] = [];
  private readonly brakeMat: THREE.MeshStandardMaterial;
  private readonly reverseMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  /** The one real light in the game: the jeep's headlamps. */
  readonly beam = new THREE.SpotLight(0xfff0cc, 0, 120, 0.62, 0.8, 1);

  constructor(private readonly car: Vehicle) {
    const c = car.cfg;
    const paint = new THREE.MeshStandardMaterial({ color: 0x2f6b4f, roughness: 0.36, metalness: 0.3 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.8 });
    const canvas = new THREE.MeshStandardMaterial({ color: 0xd8c9a3, roughness: 0.95 });
    const steel = new THREE.MeshStandardMaterial({ color: 0x9a9da1, roughness: 0.28, metalness: 0.85 });
    const seat = new THREE.MeshStandardMaterial({ color: 0x5a3b2a, roughness: 0.9 });
    const glass = new THREE.MeshStandardMaterial({ color: 0xbfe0ea, roughness: 0.1, transparent: true, opacity: 0.28 });
    reflective.push(paint, steel, glass);
    // After dark the body keeps a faint warm lift, as traffic does, so the jeep never vanishes.
    paint.emissive.set(0x2f6b4f);
    canvas.emissive.set(0xd8c9a3);
    paint.emissiveIntensity = canvas.emissiveIntensity = 0;
    this.glowMats = [paint, canvas];
    const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xffe9a8, emissiveIntensity: 0.6 });
    this.lampMat = lamp;
    this.beam.position.set(0, 0.95, -1.7);
    this.beam.target.position.set(0, -0.1, -30);
    this.root.add(this.beam, this.beam.target);
    this.brakeMat = new THREE.MeshStandardMaterial({ color: 0x7a1010, emissive: 0xff1a1a, emissiveIntensity: 0.15 });
    this.reverseMat = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, emissive: 0xffffff, emissiveIntensity: 0 });

    const body = new THREE.Group();
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, parent: THREE.Object3D = body) => {
      // Pressed steel has soft edges: round every panel thick enough to show it.
      const thin = Math.min(w, h, d);
      const geo = thin >= 0.045 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.035, thin * 0.32)) : new THREE.BoxGeometry(w, h, d);
      const mesh = new THREE.Mesh(geo, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // Chassis rails and floor.
    box(1.1, 0.14, 3.5, 0, -0.36, 0, dark);
    // Tub: floor and sides around the cabin and load bed.
    box(1.56, 0.1, 2.5, 0, -0.26, 0.55, paint);
    box(0.07, 0.5, 2.5, -0.745, 0.02, 0.55, paint);
    box(0.07, 0.5, 2.5, 0.745, 0.02, 0.55, paint);
    box(1.56, 0.5, 0.07, 0, 0.02, 1.78, paint);
    // Scuttle and bonnet.
    box(1.56, 0.56, 0.12, 0, 0.05, -0.68, paint);
    box(1.18, 0.42, 1.05, 0, 0.08, -1.24, paint);
    const bonnetTop = box(1.24, 0.05, 1.1, 0, 0.31, -1.24, paint);
    bonnetTop.rotation.x = 0.03;
    // Flat front wings over the wheels.
    box(0.32, 0.06, 0.95, -0.72, 0.02, -1.2, paint);
    box(0.32, 0.06, 0.95, 0.72, 0.02, -1.2, paint);
    box(0.32, 0.3, 0.06, -0.72, -0.12, -0.72, paint);
    box(0.32, 0.3, 0.06, 0.72, -0.12, -0.72, paint);
    // Grille panel with horizontal bars, lamps, bumper.
    box(1.14, 0.44, 0.06, 0, 0.07, -1.79, dark);
    for (let i = 0; i < 4; i++) box(0.62, 0.035, 0.03, 0, -0.06 + i * 0.085, -1.83, steel);
    const amber = new THREE.MeshStandardMaterial({ color: 0xf0a020, emissive: 0x804000, emissiveIntensity: 0.4 });
    for (const sx of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 14), lamp);
      l.rotation.x = Math.PI / 2;
      l.position.set(sx * 0.43, 0.12, -1.83);
      body.add(l);
      const ind = box(0.09, 0.06, 0.04, sx * 0.43, -0.05, -1.83, amber);
      ind.castShadow = false;
    }
    box(1.7, 0.12, 0.1, 0, -0.3, -1.9, steel);
    box(1.6, 0.12, 0.08, 0, -0.3, 1.86, steel);
    // Windscreen frame and glass.
    const ws = new THREE.Group();
    ws.position.set(0, 0.33, -0.68);
    ws.rotation.x = 0.12;
    body.add(ws);
    box(0.06, 0.62, 0.05, -0.74, 0.31, 0, dark, ws);
    box(0.06, 0.62, 0.05, 0.74, 0.31, 0, dark, ws);
    box(1.54, 0.06, 0.05, 0, 0.62, 0, dark, ws);
    box(0.04, 0.6, 0.04, 0, 0.31, 0, dark, ws);
    const g = box(1.44, 0.56, 0.02, 0, 0.31, 0, glass, ws);
    g.castShadow = false;
    // Roll hoop and canvas top.
    box(0.06, 0.74, 0.06, -0.72, 0.62, 0.5, dark);
    box(0.06, 0.74, 0.06, 0.72, 0.62, 0.5, dark);
    box(0.06, 0.72, 0.06, -0.72, 0.61, 1.74, dark);
    box(0.06, 0.72, 0.06, 0.72, 0.61, 1.74, dark);
    const top = box(1.58, 0.07, 2.56, 0, 1.0, 0.52, canvas);
    top.rotation.x = -0.012;
    box(1.5, 0.5, 0.03, 0, 0.73, 1.78, canvas);
    // Seats, dash, steering wheel.
    for (const sx of [-0.36, 0.36]) {
      box(0.5, 0.12, 0.5, sx, -0.12, 0.0, seat);
      box(0.5, 0.5, 0.1, sx, 0.16, 0.26, seat);
    }
    box(1.4, 0.22, 0.4, 0, -0.1, 1.2, seat);
    box(1.42, 0.14, 0.1, 0, 0.26, -0.6, dark);
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.02, 6, 16), dark);
    wheel.position.set(0.36, 0.33, -0.42); // right-hand drive
    wheel.rotation.x = -0.5;
    body.add(wheel);
    // Tail lamps and spare wheel.
    for (const sx of [-1, 1]) {
      const t = box(0.12, 0.14, 0.04, sx * 0.62, -0.05, 1.83, this.brakeMat);
      t.castShadow = false;
      const r = box(0.08, 0.06, 0.04, sx * 0.62, -0.17, 1.83, this.reverseMat);
      r.castShadow = false;
    }
    const spare = this.makeWheel(c.wheelRadius, dark, steel);
    spare.rotation.y = Math.PI / 2;
    spare.position.set(0.18, 0.22, 1.98);
    body.add(spare);

    this.root.add(mergeByMaterial(body));

    // Road wheels: pivot (steer) -> wheel (spin).
    for (const w of car.wheels) {
      const pivot = new THREE.Group();
      const wheelG = this.makeWheel(c.wheelRadius, dark, steel);
      if (w.lx < 0) wheelG.scale.x = -1;
      pivot.add(wheelG);
      this.root.add(pivot);
      this.steerPivots.push(pivot);
      this.wheels.push(wheelG);
    }
  }

  private makeWheel(r: number, tyreMat: THREE.Material, hubMat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.26, 18), tyreMat);
    tyre.rotation.z = Math.PI / 2;
    tyre.castShadow = true;
    g.add(tyre);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, 0.27, 12), hubMat);
    hub.rotation.z = Math.PI / 2;
    g.add(hub);
    // Lugs and a painted tread block so rotation is visible.
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const lug = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.05), tyreMat);
      lug.position.set(0.135, Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36);
      g.add(lug);
    }
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const block = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.05, 0.09), tyreMat);
      block.position.set(0, Math.cos(a) * r, Math.sin(a) * r);
      block.rotation.x = a;
      g.add(block);
    }
    return mergeByMaterial(g);
  }

  /** Copy physics state onto the model. `pos`/`quat` are the interpolated body transform. */
  private glowMats: THREE.MeshStandardMaterial[] = [];

  update(pos: THREE.Vector3, quat: THREE.Quaternion, braking: boolean, lamps = 0) {
    this.beam.intensity = lamps * 130;
    this.beam.visible = lamps > 0.01;
    this.lampMat.emissiveIntensity = 0.6 + lamps * 3;
    for (const m of this.glowMats) m.emissiveIntensity = lamps * 0.1;
    const car = this.car;
    const c = car.cfg;
    this.root.position.copy(pos);
    this.root.quaternion.copy(quat);
    car.wheels.forEach((w, i) => {
      const pivot = this.steerPivots[i];
      pivot.position.set(w.lx + Math.sign(w.lx) * 0.02, c.mountY - w.length, w.lz);
      pivot.rotation.y = w.front ? -car.steerAngle : 0;
      this.wheels[i].rotation.x = -w.spin;
    });
    this.brakeMat.emissiveIntensity = braking ? 2.2 : 0.15 + lamps * 0.7;
    this.reverseMat.emissiveIntensity = car.gear < 0 ? 1.5 : 0;
  }
}
