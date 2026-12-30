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

const UP = new THREE.Vector3(0, 1, 0);

/** The registration plate: a fictional number in the yellow of a Kerala taxi. */
function plateTexture(): THREE.Texture {
  const cv = document.createElement('canvas');
  cv.width = 256;
  cv.height = 64;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#f2c81c';
  g.fillRect(0, 0, 256, 64);
  g.strokeStyle = '#161616';
  g.lineWidth = 4;
  g.strokeRect(4, 4, 248, 56);
  g.fillStyle = '#161616';
  g.font = '700 38px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('KL 73 J 2607', 128, 34);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * The hill jeep every Wayanad stand has: open sides, canvas top, flat wings,
 * slotted grille, a garland across the nose. A generic design, not any maker's.
 * Local axes match the physics body: +x right, +y up, -z forward.
 */
export class JeepModel {
  readonly root = new THREE.Group();
  private readonly wheels: THREE.Group[] = [];
  private readonly steerPivots: THREE.Group[] = [];
  private readonly brakeMat: THREE.MeshStandardMaterial;
  private readonly reverseMat: THREE.MeshStandardMaterial;
  private readonly lampMat: THREE.MeshStandardMaterial;
  private readonly steering: THREE.Group;
  /** The one real light in the game: the jeep's headlamps. */
  readonly beam = new THREE.SpotLight(0xfff0cc, 0, 120, 0.62, 0.8, 1);

  constructor(private readonly car: Vehicle) {
    const c = car.cfg;
    const paint = new THREE.MeshPhysicalMaterial({ color: 0x1d6a4a, roughness: 0.45, metalness: 0.1, clearcoat: 0.6, clearcoatRoughness: 0.25 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d1f, roughness: 0.82 });
    const rubber = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.95 });
    const canvas = new THREE.MeshStandardMaterial({ color: 0xe2d2a6, roughness: 0.95 });
    const steel = new THREE.MeshStandardMaterial({ color: 0xb4b7bb, roughness: 0.25, metalness: 0.9 });
    const cream = new THREE.MeshStandardMaterial({ color: 0xefe6cf, roughness: 0.5, metalness: 0.1 });
    const seat = new THREE.MeshStandardMaterial({ color: 0x6b3f2a, roughness: 0.85 });
    const glass = new THREE.MeshStandardMaterial({ color: 0xcfe8ee, roughness: 0.08, metalness: 0.2, transparent: true, opacity: 0.25 });
    const skin = new THREE.MeshStandardMaterial({ color: 0x8a5a3c, roughness: 0.8 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0xf3efe4, roughness: 0.9 });
    const flower = new THREE.MeshStandardMaterial({ color: 0xf59a1b, roughness: 0.9 });
    reflective.push(paint, steel, glass, cream);
    // After dark the body keeps a faint warm lift, as traffic does, so the jeep never vanishes.
    paint.emissive.set(0x1d6a4a);
    canvas.emissive.set(0xe2d2a6);
    paint.emissiveIntensity = canvas.emissiveIntensity = 0;
    this.glowMats = [paint, canvas];
    const lamp = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xffe9a8, emissiveIntensity: 0.6, roughness: 0.2 });
    this.lampMat = lamp;
    this.beam.position.set(0, 0.95, -1.7);
    this.beam.target.position.set(0, -0.1, -30);
    this.root.add(this.beam, this.beam.target);
    this.brakeMat = new THREE.MeshStandardMaterial({ color: 0x7a1010, emissive: 0xff1a1a, emissiveIntensity: 0.15 });
    this.reverseMat = new THREE.MeshStandardMaterial({ color: 0xcfcfcf, emissive: 0xffffff, emissiveIntensity: 0 });
    const amber = new THREE.MeshStandardMaterial({ color: 0xf0a020, emissive: 0x804000, emissiveIntensity: 0.4 });

    const body = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D = body, shadow = true) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = shadow;
      parent.add(mesh);
      return mesh;
    };
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material, parent: THREE.Object3D = body) => {
      // Pressed steel has soft edges: round every panel thick enough to show it.
      const thin = Math.min(w, h, d);
      const geo = thin >= 0.045 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(0.035, thin * 0.32)) : new THREE.BoxGeometry(w, h, d);
      const mesh = add(geo, m, parent);
      mesh.position.set(x, y, z);
      return mesh;
    };
    /** A round bar between two points. */
    const tube = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, m: THREE.Material, parent: THREE.Object3D = body) => {
      const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz), d = b.clone().sub(a);
      const mesh = add(new THREE.CylinderGeometry(r, r, d.length(), 8), m, parent);
      mesh.position.copy(a).addScaledVector(d, 0.5);
      mesh.quaternion.setFromUnitVectors(UP, d.normalize());
      return mesh;
    };
    /** A panel cut from its side view (forward, up) and given a width across the jeep. */
    const side = (shape: THREE.Shape, width: number, x: number, m: THREE.Material, bevel = 0.012) => {
      const geo = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 10 });
      geo.translate(0, 0, -(width - bevel * 2) / 2);
      geo.rotateY(Math.PI / 2);
      const mesh = add(geo, m);
      mesh.position.x = x;
      return mesh;
    };
    /** A panel cut from its front view (across, up) and given a length along the jeep, starting at z. */
    const front = (shape: THREE.Shape, length: number, z: number, m: THREE.Material, bevel = 0.02) => {
      const geo = new THREE.ExtrudeGeometry(shape, { depth: length - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10 });
      const mesh = add(geo, m);
      mesh.position.z = z + bevel;
      return mesh;
    };

    // Chassis rails, floor, and the dark underside.
    box(1.0, 0.14, 3.5, 0, -0.38, 0, dark);
    box(1.5, 0.08, 2.5, 0, -0.27, 0.57, paint);

    // Tub sides: one pressing, with the cut-down door opening and the rear wheel arch.
    const flank = new THREE.Shape();
    flank.moveTo(0.7, -0.3);
    flank.lineTo(0.7, 0.3);
    flank.lineTo(0.48, 0.3);
    flank.quadraticCurveTo(0.36, 0.28, 0.3, 0.06);
    flank.quadraticCurveTo(0.28, 0.0, 0.2, 0.0);
    flank.lineTo(-0.32, 0.0);
    flank.quadraticCurveTo(-0.42, 0.0, -0.46, 0.08);
    flank.quadraticCurveTo(-0.52, 0.28, -0.64, 0.3);
    flank.lineTo(-1.84, 0.3);
    flank.lineTo(-1.84, -0.3);
    flank.lineTo(-1.68, -0.3);
    flank.absarc(-1.2, -0.3, 0.48, Math.PI, 0, true);
    flank.lineTo(0.7, -0.3);
    for (const sx of [-1, 1]) {
      side(flank, 0.06, sx * 0.75, paint);
      // A cream coach line, and the rolled lip over the rear wheel.
      box(0.012, 0.028, 1.1, sx * 0.783, 0.2, 1.25, cream).castShadow = false;
      box(0.012, 0.028, 0.6, sx * 0.783, 0.2, -1.2, cream).castShadow = false;
      const lip = add(new THREE.TorusGeometry(0.49, 0.03, 6, 14, Math.PI), paint);
      lip.rotation.y = Math.PI / 2;
      lip.position.set(sx * 0.775, -0.3, 1.2);
      // Step below the door.
      box(0.17, 0.035, 0.86, sx * 0.84, -0.31, -0.02, dark);
      tube(sx * 0.76, -0.31, -0.3, sx * 0.84, -0.31, -0.3, 0.015, dark);
      tube(sx * 0.76, -0.31, 0.26, sx * 0.84, -0.31, 0.26, 0.015, dark);
      // Mud flaps.
      box(0.3, 0.24, 0.02, sx * 0.75, -0.44, 1.74, rubber);
    }
    // Tailgate.
    box(1.56, 0.6, 0.07, 0, 0.0, 1.81, paint);
    box(1.3, 0.03, 0.012, 0, 0.14, 1.848, cream).castShadow = false;
    // Scuttle.
    box(1.56, 0.58, 0.14, 0, 0.05, -0.68, paint);

    // Bonnet: a rounded pressing, narrower at the top.
    const hood = new THREE.Shape();
    hood.moveTo(-0.58, -0.24);
    hood.lineTo(0.58, -0.24);
    hood.lineTo(0.565, 0.2);
    hood.quadraticCurveTo(0.555, 0.335, 0.4, 0.345);
    hood.quadraticCurveTo(0, 0.37, -0.4, 0.345);
    hood.quadraticCurveTo(-0.555, 0.335, -0.565, 0.2);
    hood.lineTo(-0.58, -0.24);
    front(hood, 1.1, -1.78, paint);
    // The centre hinge and the side catches.
    box(0.02, 0.014, 1.02, 0, 0.362, -1.24, steel).castShadow = false;
    for (const sx of [-1, 1]) box(0.014, 0.07, 0.05, sx * 0.578, 0.12, -1.05, steel).castShadow = false;

    // Grille: a flat panel with upright slots and the lamps set into it.
    const nose = new THREE.Shape();
    nose.moveTo(-0.62, -0.26);
    nose.lineTo(0.62, -0.26);
    nose.lineTo(0.62, 0.24);
    nose.quadraticCurveTo(0.61, 0.36, 0.47, 0.37);
    nose.lineTo(-0.47, 0.37);
    nose.quadraticCurveTo(-0.61, 0.36, -0.62, 0.24);
    nose.lineTo(-0.62, -0.26);
    front(nose, 0.07, -1.84, paint, 0.014);
    for (let i = -4; i <= 4; i++) box(0.036, 0.34, 0.02, i * 0.062, 0.07, -1.845, dark).castShadow = false;
    for (const sx of [-1, 1]) {
      const bezel = add(new THREE.TorusGeometry(0.108, 0.02, 8, 20), steel);
      bezel.position.set(sx * 0.43, 0.12, -1.85);
      const lens = add(new THREE.SphereGeometry(0.1, 16, 8), lamp, body, false);
      lens.scale.z = 0.4;
      lens.position.set(sx * 0.43, 0.12, -1.845);
      const ind = add(new THREE.CylinderGeometry(0.042, 0.042, 0.03, 12), amber, body, false);
      ind.rotation.x = Math.PI / 2;
      ind.position.set(sx * 0.43, -0.09, -1.85);
    }

    // Flat front wings that curl down at the nose.
    const wing = new THREE.Shape();
    wing.moveTo(0.7, 0.1);
    wing.lineTo(1.4, 0.1);
    wing.quadraticCurveTo(1.72, 0.1, 1.78, -0.16);
    wing.lineTo(1.73, -0.17);
    wing.quadraticCurveTo(1.68, 0.055, 1.4, 0.055);
    wing.lineTo(0.7, 0.055);
    wing.lineTo(0.7, 0.1);
    for (const sx of [-1, 1]) {
      side(wing, 0.38, sx * 0.745, paint);
      // The wing's rear apron, down to the step.
      box(0.36, 0.38, 0.05, sx * 0.745, -0.12, -0.72, paint);
    }

    // Bumpers.
    box(1.78, 0.11, 0.09, 0, -0.33, -1.94, steel);
    for (const sx of [-1, 1]) {
      box(0.07, 0.2, 0.06, sx * 0.34, -0.3, -1.99, steel);
      box(0.1, 0.08, 0.2, sx * 0.42, -0.33, -1.84, dark);
      box(0.5, 0.11, 0.08, sx * 0.56, -0.33, 1.88, steel);
    }

    // Windscreen: body-colour frame, split glass, wipers.
    const ws = new THREE.Group();
    ws.position.set(0, 0.33, -0.68);
    ws.rotation.x = 0.12;
    body.add(ws);
    box(0.065, 0.66, 0.05, -0.745, 0.33, 0, paint, ws);
    box(0.065, 0.66, 0.05, 0.745, 0.33, 0, paint, ws);
    box(1.55, 0.065, 0.05, 0, 0.66, 0, paint, ws);
    box(1.55, 0.065, 0.05, 0, 0.03, 0, paint, ws);
    box(0.035, 0.6, 0.04, 0, 0.33, 0, paint, ws);
    box(1.44, 0.58, 0.014, 0, 0.34, 0, glass, ws).castShadow = false;
    for (const sx of [-0.36, 0.36]) tube(sx - 0.2, 0.09, -0.025, sx + 0.08, 0.3, -0.025, 0.008, dark, ws).castShadow = false;
    // Mirrors on stalks.
    for (const sx of [-1, 1]) {
      tube(sx * 0.77, 0.26, -0.03, sx * 0.94, 0.34, -0.05, 0.012, dark, ws);
      box(0.03, 0.15, 0.1, sx * 0.95, 0.36, -0.05, dark, ws);
    }

    // The frame for the top, the canvas with its sag between the bows, and the rolled-up side curtains.
    for (const sx of [-1, 1]) {
      tube(sx * 0.74, 0.28, 0.5, sx * 0.74, 0.97, 0.5, 0.024, dark);
      tube(sx * 0.74, 0.28, 1.78, sx * 0.74, 0.97, 1.78, 0.024, dark);
      tube(sx * 0.74, 0.96, -0.6, sx * 0.74, 0.96, 1.78, 0.02, dark);
      const roll = tube(sx * 0.775, 0.93, -0.5, sx * 0.775, 0.93, 1.78, 0.05, canvas);
      roll.castShadow = false;
      for (const z of [-0.2, 0.6, 1.4]) box(0.115, 0.115, 0.03, sx * 0.775, 0.93, z, seat).castShadow = false;
    }
    const top = new THREE.Shape();
    top.moveTo(0.68, 0.965);
    top.lineTo(0.62, 1.005);
    top.lineTo(0.05, 0.985);
    top.lineTo(-0.5, 1.008);
    top.lineTo(-1.15, 0.985);
    top.lineTo(-1.8, 1.008);
    top.lineTo(-1.86, 0.95);
    top.lineTo(-1.8, 0.962);
    top.lineTo(-1.15, 0.94);
    top.lineTo(-0.5, 0.962);
    top.lineTo(0.05, 0.94);
    top.lineTo(0.62, 0.958);
    top.lineTo(0.68, 0.965);
    side(top, 1.62, 0, canvas);
    // Back curtain with its clear window.
    box(1.54, 0.64, 0.03, 0, 0.65, 1.83, canvas);
    box(0.74, 0.26, 0.012, 0, 0.72, 1.848, glass).castShadow = false;

    // Seats: two in front, benches along the sides behind, as a shared jeep has.
    for (const sx of [-0.36, 0.36]) {
      box(0.52, 0.13, 0.5, sx, -0.12, 0.02, seat);
      box(0.52, 0.56, 0.11, sx, 0.18, 0.3, seat).rotation.x = 0.1;
    }
    for (const sx of [-1, 1]) {
      box(0.34, 0.1, 1.2, sx * 0.53, -0.08, 1.14, seat);
      box(0.06, 0.3, 1.2, sx * 0.69, 0.12, 1.14, seat);
    }
    // Dash, column and wheel (right-hand drive).
    box(1.42, 0.16, 0.1, 0, 0.26, -0.6, dark);
    tube(0.36, 0.18, -0.6, 0.36, 0.33, -0.4, 0.018, dark);
    this.steering = new THREE.Group();
    this.steering.position.set(0.36, 0.33, -0.4);
    this.steering.rotation.x = -0.93;
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.018, 6, 18), dark);
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.025, 0.012), dark);
    const spoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.17, 0.012), dark);
    spoke2.position.y = -0.085;
    this.steering.add(rim, spoke, spoke2);
    this.root.add(this.steering);

    // The driver: white shirt, hands on the wheel.
    const torso = add(new THREE.CapsuleGeometry(0.155, 0.3, 4, 10), shirt);
    torso.position.set(0.36, 0.2, 0.14);
    torso.rotation.x = 0.08;
    const head = add(new THREE.SphereGeometry(0.112, 14, 10), skin);
    head.position.set(0.36, 0.64, 0.1);
    const hair = add(new THREE.SphereGeometry(0.118, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52), dark);
    hair.position.set(0.36, 0.652, 0.115);
    hair.rotation.x = 0.35;
    add(new THREE.CylinderGeometry(0.05, 0.055, 0.1, 8), skin).position.set(0.36, 0.5, 0.11);
    for (const sx of [-1, 1]) {
      tube(0.36 + sx * 0.17, 0.4, 0.1, 0.36 + sx * 0.2, 0.26, -0.12, 0.048, shirt);
      tube(0.36 + sx * 0.2, 0.26, -0.12, 0.36 + sx * 0.14, 0.36, -0.36, 0.036, skin);
      // Thighs, so the seat is not empty from the side.
      tube(0.36 + sx * 0.09, -0.02, 0.12, 0.36 + sx * 0.1, 0.0, -0.3, 0.07, dark);
    }

    // Marigolds strung across the nose, as on any jeep that has been blessed.
    for (let i = 0; i <= 16; i++) {
      const t = i / 16 - 0.5;
      const bloom = add(new THREE.IcosahedronGeometry(0.034, 0), flower, body, false);
      bloom.position.set(t * 1.12, 0.3 - 0.13 * (1 - 4 * t * t), -1.875 - 0.01 * (1 - 4 * t * t));
      bloom.rotation.set(i, i * 2.1, 0);
    }

    // Tail lamps, and the spare on the back.
    for (const sx of [-1, 1]) {
      const t = add(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 12), this.brakeMat, body, false);
      t.rotation.x = Math.PI / 2;
      t.position.set(sx * 0.68, 0.16, 1.85);
      const r = add(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 10), this.reverseMat, body, false);
      r.rotation.x = Math.PI / 2;
      r.position.set(sx * 0.68, 0.04, 1.85);
    }
    const spare = this.makeWheel(c.wheelRadius, rubber, cream, steel, dark);
    spare.rotation.y = -Math.PI / 2;
    spare.position.set(-0.2, 0.24, 1.98);
    box(0.12, 0.12, 0.14, -0.2, 0.24, 1.88, dark);
    body.add(spare);

    this.root.add(mergeByMaterial(body));

    // Number plates keep their own mesh: they are the only textured parts.
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(), roughness: 0.6 });
    const plateGeo = new THREE.PlaneGeometry(0.44, 0.11);
    const frontPlate = new THREE.Mesh(plateGeo, plateMat);
    frontPlate.rotation.y = Math.PI;
    frontPlate.position.set(0, -0.33, -1.99);
    const rearPlate = new THREE.Mesh(plateGeo, plateMat);
    rearPlate.position.set(0.42, -0.12, 1.852);
    this.root.add(frontPlate, rearPlate);

    // Road wheels: pivot (steer) -> wheel (spin).
    for (const w of car.wheels) {
      const pivot = new THREE.Group();
      const wheelG = this.makeWheel(c.wheelRadius, rubber, cream, steel, dark);
      if (w.lx < 0) wheelG.scale.x = -1;
      pivot.add(wheelG);
      this.root.add(pivot);
      this.steerPivots.push(pivot);
      this.wheels.push(wheelG);
    }
  }

  /** A wheel with its outer face towards +x: a rounded tyre with tread, a dished cream rim and a bright hub cap. */
  private makeWheel(r: number, tyreMat: THREE.Material, rimMat: THREE.Material, capMat: THREE.Material, holeMat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const lathe = (pts: [number, number][], m: THREE.Material, segs: number) => {
      const geo = new THREE.LatheGeometry(pts.map(([rad, y]) => new THREE.Vector2(rad, y)), segs);
      geo.rotateZ(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = true;
      g.add(mesh);
    };
    const w = 0.13;
    lathe([[r * 0.62, w - 0.01], [r * 0.86, w], [r * 0.955, w - 0.025], [r * 0.985, w - 0.06], [r * 0.985, -w + 0.06], [r * 0.955, -w + 0.025], [r * 0.86, -w], [r * 0.62, -w + 0.01]], tyreMat, 24);
    lathe([[r * 0.66, w - 0.005], [r * 0.63, w - 0.03], [r * 0.56, w - 0.05], [r * 0.5, w - 0.085], [r * 0.3, w - 0.07], [r * 0.24, w - 0.03]], rimMat, 20);
    lathe([[r * 0.24, w - 0.03], [r * 0.2, w + 0.005], [r * 0.1, w + 0.02], [0.001, w + 0.024]], capMat, 14);
    // The inner face, so the back of the wheel is not hollow.
    lathe([[r * 0.62, -w + 0.01], [0.001, -w + 0.02]], holeMat, 14);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.02, 6), capMat);
      nut.rotation.z = Math.PI / 2;
      nut.position.set(w - 0.055, Math.cos(a) * r * 0.36, Math.sin(a) * r * 0.36);
      g.add(nut);
      // Slots in the rim, which also show the wheel turning.
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.035, 0.07), holeMat);
      const b = a + Math.PI / 5;
      slot.position.set(w - 0.082, Math.cos(b) * r * 0.44, Math.sin(b) * r * 0.44);
      slot.rotation.x = b;
      g.add(slot);
    }
    // Chunky tread on both shoulders, staggered.
    for (let i = 0; i < 18; i++) {
      for (const sx of [-1, 1]) {
        const a = ((i + (sx > 0 ? 0.5 : 0)) / 18) * Math.PI * 2;
        const block = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.075), tyreMat);
        block.position.set(sx * 0.065, Math.cos(a) * r * 0.985, Math.sin(a) * r * 0.985);
        block.rotation.x = a;
        g.add(block);
      }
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
    // The wheel in the driver's hands turns with the road wheels.
    this.steering.rotation.z = car.steerAngle * 2.6;
    this.brakeMat.emissiveIntensity = braking ? 2.2 : 0.15 + lamps * 0.7;
    this.reverseMat.emissiveIntensity = car.gear < 0 ? 1.5 : 0;
  }
}
