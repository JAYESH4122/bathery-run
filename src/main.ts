import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { EngineAudio } from './audio/engineAudio';
import { ChaseCamera } from './camera/chaseCamera';
import { Perf } from './core/perf';
import { Input } from './input/input';
import { Hud } from './ui/hud';
import { JEEP } from './vehicle/config';
import { VehicleEffects } from './vehicle/effects';
import { JeepModel } from './vehicle/jeepModel';
import { Vehicle } from './vehicle/vehicle';
import { buildEnvironment } from './world/environment';
import { Land } from './world/land';
import { buildRoadMeshes } from './world/roadMesh';
import { RoadNetwork } from './world/roads';
import { Terrain } from './world/terrain';
import { Town } from './world/town';
import { buildSignAtlas, townMaterial, wireMaterial } from './world/townMaterial';
import { treeUniforms } from './world/vegetation';

const PHYSICS_DT = 1 / 120;
const MAX_STEPS = 8;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

async function boot() {
  const params = new URLSearchParams(location.search);
  const coarse = matchMedia('(pointer: coarse)').matches;
  const canvas = $<HTMLCanvasElement>('game');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !coarse, powerPreference: 'high-performance' });
  const maxRatio = Math.min(devicePixelRatio || 1, coarse ? 1.5 : 2);
  let pixelRatio = maxRatio;
  renderer.setPixelRatio(pixelRatio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  // Two detail levels. Phones (or ?low) see less far and grow fewer trees; ?high forces the full view.
  const low = params.has('low') || (coarse && !params.has('high'));
  const view = low
    ? { radius: 448, treeRadius: 230, treeDensity: 0.55, fog: { near: 140, far: 1500 }, shadowReach: 10, shadowMap: 1024 }
    : { radius: 896, treeRadius: 380, treeDensity: 1, fog: { near: 300, far: 2800 }, shadowReach: 48, shadowMap: 2048 };

  const [, roads] = await Promise.all([RAPIER.init(), RoadNetwork.load('./world/roads.json')]);
  const land = await Land.load('./world/', roads);
  const [town, signs] = await Promise.all([Town.load('./world/', land), buildSignAtlas(low ? 512 : 1024)]);
  land.blocked = (x, z) => town.inside(x, z, 1.2);

  // ---- Physics world: the ground arrives tile by tile from the terrain ----
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYSICS_DT;
  const car = new Vehicle(RAPIER, world, JEEP);
  car.setGroundQuery(land.ground);

  // ---- Scene ----
  const scene = new THREE.Scene();
  const env = buildEnvironment(scene, view.fog, view.shadowReach, view.shadowMap);
  const terrain = new Terrain(land, RAPIER, world, { ...view, town: { source: town, material: townMaterial(signs), wires: wireMaterial() } });
  scene.add(terrain.group);
  // Roads and water are drawn on the fine terrain only, and dissolve before it runs out.
  const fade = { value: new THREE.Vector2(view.radius - 200, view.radius - 100) };
  treeUniforms.uTreeFade.value.set(view.treeRadius - 70, view.treeRadius);
  const roadMeshes = buildRoadMeshes(roads, land, fade);
  scene.add(roadMeshes.group);
  const carveProbe = { t: 1, y: 0, edge: 1e9 };
  const water = land.water.buildMeshes(384, (x, z) => roads.carve(x, z, carveProbe).t < 0.6, fade);
  scene.add(water.group);
  const jeep = new JeepModel(car);
  scene.add(jeep.root);
  const effects = new VehicleEffects(car);
  scene.add(effects.group);
  const chase = new ChaseCamera(1);
  chase.sight = (ax, az, bx, bz, y) => town.clearAlong(ax, az, bx, bz, y);
  const groundAt = (x: number, z: number) => land.groundAt(x, z);

  const input = new Input($('touch'));
  const hud = new Hud(car, roads, input);
  hud.datum = land.datum;
  const audio = new EngineAudio();
  const perf = new Perf($('perf'), renderer);
  if (coarse) {
    input.device = 'touch';
  }

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    chase.camera.aspect = w / h;
    chase.camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  // ---- Spawning ----
  const basis = new THREE.Matrix4(), poseQuat = new THREE.Quaternion();
  const vx = new THREE.Vector3(), vy = new THREE.Vector3(), vz = new THREE.Vector3();
  /** Set the jeep down at (x, z) facing `heading`, tilted to match the ground there. */
  function setDown(x: number, z: number, heading: number) {
    terrain.ensure(x, z);
    const h = (px: number, pz: number) => land.heightAt(px, pz);
    const y = h(x, z);
    // Ground normal from a jeep-sized cross of height samples.
    vy.set(h(x - 1.2, z) - h(x + 1.2, z), 2.4, h(x, z - 1.2) - h(x, z + 1.2)).normalize();
    // Jeep axes: -z forward, x right, y up.
    vz.set(-Math.sin(heading), 0, Math.cos(heading));
    vx.crossVectors(vy, vz).normalize();
    vz.crossVectors(vx, vy);
    poseQuat.setFromRotationMatrix(basis.makeBasis(vx, vy, vz));
    const rest = car.restHeight() + 0.04;
    car.placePose(x + vy.x * rest, y + vy.y * rest, z + vy.z * rest, poseQuat);
    snapRender();
  }
  function placeOnRoad(x: number, z: number, minRank: number, keepHeading?: number) {
    const hit = roads.nearest(x, z, 1e6, minRank) ?? roads.nearest(x, z, 1e6);
    if (!hit) {
      setDown(x, z, keepHeading ?? 0);
      return;
    }
    let heading = Math.atan2(hit.dx, -hit.dz);
    // Face the way the jeep was already pointing, and keep left.
    if (keepHeading !== undefined && Math.cos(heading - keepHeading) < 0) heading += Math.PI;
    const side = Math.min(hit.seg.halfWidth * 0.45, 2);
    setDown(hit.x - Math.cos(heading) * side, hit.z - Math.sin(heading) * side, heading);
  }
  const prevPos = new THREE.Vector3(), curPos = new THREE.Vector3(), renderPos = new THREE.Vector3();
  const prevQuat = new THREE.Quaternion(), curQuat = new THREE.Quaternion(), renderQuat = new THREE.Quaternion();
  function readBody() {
    const p = car.body.translation(), q = car.body.rotation();
    curPos.set(p.x, p.y, p.z);
    curQuat.set(q.x, q.y, q.z, q.w);
  }
  function snapRender() {
    readBody();
    prevPos.copy(curPos);
    prevQuat.copy(curQuat);
    chase.snap();
    effects.clear();
  }
  placeOnRoad(0, 0, 6);

  // ---- State ----
  let running = false;
  let paused = false;
  let accumulator = 0;
  let last = performance.now();
  let slowWindows = 0, fastWindows = 0, windowTimer = 0;
  let swimming = 0, clock = 0;
  /** Fixed camera for automated screenshots: [x, y, z, lookX, lookY, lookZ]. */
  const debug: { cam: number[] | null } = { cam: null };

  function setPaused(p: boolean) {
    if (!running) return;
    paused = p;
    $('pause').hidden = !p;
    audio.suspend(p);
    last = performance.now();
  }

  input.onAction((a) => {
    if (a === 'perf') perf.toggle();
    if (!running) return;
    if (a === 'pause') setPaused(!paused);
    if (paused) return;
    if (a === 'reset') {
      const p = car.body.translation();
      placeOnRoad(p.x, p.z, 0, car.heading);
      hud.toast('Back on the road');
    }
    if (a === 'camera') hud.toast(`Camera: ${chase.nextMode()}`, 1.2);
    if (a === 'mute') hud.toast(audio.toggleMute() ? 'Sound off' : 'Sound on', 1.2);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) setPaused(true);
  });

  function fixedStep() {
    prevPos.copy(curPos);
    prevQuat.copy(curQuat);
    car.step(input.state, PHYSICS_DT);
    world.step();
    readBody();
  }

  function frame(now: number) {
    requestAnimationFrame(frame);
    const frameMs = now - last;
    last = now;
    const dt = Math.min(frameMs / 1000, 0.1);
    let physicsMs = 0;

    input.update();
    if (running && !paused) {
      accumulator += dt;
      const t0 = performance.now();
      let steps = 0;
      while (accumulator >= PHYSICS_DT && steps < MAX_STEPS) {
        fixedStep();
        accumulator -= PHYSICS_DT;
        steps++;
      }
      if (steps === MAX_STEPS) accumulator = 0;
      physicsMs = performance.now() - t0;

      // Housekeeping: upside down, or off the edge of the map.
      const b = roads.bounds;
      const out = Math.max(b.minX - curPos.x, curPos.x - b.maxX, b.minZ - curPos.z, curPos.z - b.maxZ);
      // Deep water: a jeep is not a boat.
      swimming = land.waterDepthAt(curPos.x, curPos.z) > 0.75 && car.speed < 4 ? swimming + dt : 0;
      if (swimming > 1.6) {
        swimming = 0;
        placeOnRoad(curPos.x, curPos.z, 0, car.heading);
        hud.toast("Jeeps don't swim");
      } else if (car.flippedFor > 1.5 || curPos.y < land.groundAt(curPos.x, curPos.z) - 6) {
        placeOnRoad(curPos.x, curPos.z, 0, car.heading);
        hud.toast('Back on your wheels');
      } else if (out > 220) {
        placeOnRoad(curPos.x, curPos.z, 0);
        hud.toast("That's the edge of the map for now");
      }
    }

    const alpha = running && !paused ? accumulator / PHYSICS_DT : 1;
    renderPos.lerpVectors(prevPos, curPos, alpha);
    renderQuat.slerpQuaternions(prevQuat, curQuat, alpha);

    const braking = car.gear > 0 ? input.state.brake > 0.05 : input.state.throttle > 0.05;
    jeep.update(renderPos, renderQuat, braking || input.state.handbrake);
    if (!paused) {
      effects.update(running ? dt : 0);
      if (running) {
        chase.update(dt, car, renderPos, renderQuat, groundAt);
      } else {
        // Start screen: slow orbit around the parked jeep.
        const a = now * 0.00012 + 0.6;
        const ox = renderPos.x + Math.sin(a) * 7.5, oz = renderPos.z + Math.cos(a) * 7.5;
        chase.camera.position.set(ox, Math.max(renderPos.y + 1.6, land.groundAt(ox, oz) + 1.2), oz);
        chase.camera.lookAt(renderPos.x, renderPos.y + 0.2, renderPos.z);
      }
      clock += dt;
      if (debug.cam) {
        chase.camera.position.set(debug.cam[0], debug.cam[1], debug.cam[2]);
        chase.camera.up.set(0, 1, 0);
        chase.camera.lookAt(debug.cam[3], debug.cam[4], debug.cam[5]);
      }
      env.follow(renderPos, clock);
      water.material.uniforms.uTime.value = clock;
      treeUniforms.uTime.value = clock;
      treeUniforms.uTreeCam.value.copy(chase.camera.position);
      // New ground is built a little at a time so a fast drive never stalls a frame.
      terrain.update(renderPos.x, renderPos.z, 3);
      roadMeshes.cull(renderPos.x, renderPos.z, fade.value.y);
      // Water dissolves at the same distance as the roads: skip the chunks beyond it.
      for (const m of water.group.children as THREE.Mesh[]) {
        const bs = m.geometry.boundingSphere!;
        m.visible = Math.hypot(bs.center.x - renderPos.x, bs.center.z - renderPos.z) < fade.value.y + bs.radius;
      }
      effects.setViewport(renderer.domElement.height, chase.camera.fov);
      if (running) {
        hud.update(dt);
        audio.update(car);
      }
    }
    renderer.render(scene, chase.camera);

    perf.frame(frameMs, physicsMs);
    perf.update(dt);

    // Dynamic resolution: trade pixels for frame rate on weak GPUs.
    windowTimer += dt;
    if (windowTimer > 1 && running && !paused) {
      windowTimer = 0;
      const avg = perf.recentAvg(50);
      slowWindows = avg > 21 ? slowWindows + 1 : 0;
      fastWindows = avg < 12 ? fastWindows + 1 : 0;
      if (slowWindows >= 2 && pixelRatio > 0.6) {
        pixelRatio = Math.max(0.6, pixelRatio - 0.2);
        renderer.setPixelRatio(pixelRatio);
        resize();
        slowWindows = 0;
      } else if (fastWindows >= 6 && pixelRatio < maxRatio) {
        pixelRatio = Math.min(maxRatio, pixelRatio + 0.1);
        renderer.setPixelRatio(pixelRatio);
        resize();
        fastWindows = 0;
      }
    }
  }

  // ---- Screens ----
  const startBtn = $<HTMLButtonElement>('startBtn');
  // Lay out all the land around the start before the first frame, a slice at a time.
  startBtn.textContent = 'Laying out the land…';
  while (terrain.update(curPos.x, curPos.z, 14) > 0) await new Promise((r) => setTimeout(r, 0));
  startBtn.disabled = false;
  startBtn.textContent = 'Start driving';
  startBtn.focus();
  const start = () => {
    if (running) return;
    running = true;
    $('start').hidden = true;
    hud.show();
    $('touch').hidden = input.device !== 'touch';
    document.body.classList.toggle('touch', input.device === 'touch');
    audio.start();
    chase.snap();
    last = performance.now();
  };
  startBtn.addEventListener('click', start);
  let creditsFrom: HTMLElement = $('start');
  const openCredits = (from: HTMLElement) => {
    creditsFrom = from;
    from.hidden = true;
    $('credits').hidden = false;
  };
  $('creditsBtn').addEventListener('click', () => openCredits($('start')));
  $('pauseCredits').addEventListener('click', () => openCredits($('pause')));
  $('creditsBack').addEventListener('click', () => {
    $('credits').hidden = true;
    creditsFrom.hidden = false;
  });
  $('resumeBtn').addEventListener('click', () => setPaused(false));

  if (params.has('tune')) void import('./ui/tuning').then((m) => m.openTuning(car));
  if (params.has('perf')) perf.toggle();

  // Hook for automated checks and replays.
  (window as unknown as Record<string, unknown>).__bathery = {
    car, input, perf, roads, land, terrain, town, renderer, scene, start, chase, setDown, debug,
    info: () => ({
      ...perf.stats(), roadTriangles: roadMeshes.triangles, waterTriangles: water.triangles, segs: roads.segs.length,
      tiles: terrain.tileCount, treeTriangles: terrain.treeTriangles, worstBuildMs: terrain.worstBuildMs, townTriangles: terrain.townTriangles, buildings: terrain.buildings,
    }),
  };
  if (params.has('autostart')) start();
  requestAnimationFrame(frame);
}

boot().catch((e) => {
  console.error(e);
  const btn = document.getElementById('startBtn');
  if (btn) btn.textContent = 'Could not start. See console.';
});
