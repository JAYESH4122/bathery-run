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
import { buildRoadMeshes } from './world/roadMesh';
import { RoadNetwork } from './world/roads';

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

  const [, roads] = await Promise.all([RAPIER.init(), RoadNetwork.load('./world/roads.json')]);

  // ---- Physics world: one flat plane this milestone ----
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYSICS_DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(8000, 1, 8000).setTranslation(0, -1, 0).setFriction(0.6));
  const car = new Vehicle(RAPIER, world, JEEP);
  car.setSurfaceQuery(roads.surfaceAt);

  // ---- Scene ----
  const scene = new THREE.Scene();
  const env = buildEnvironment(scene, roads.bounds, true);
  const roadMeshes = buildRoadMeshes(roads);
  scene.add(roadMeshes.group);
  const jeep = new JeepModel(car);
  scene.add(jeep.root);
  const effects = new VehicleEffects(car);
  scene.add(effects.group);
  const chase = new ChaseCamera(1);

  const input = new Input($('touch'));
  const hud = new Hud(car, roads, input);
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
  function placeOnRoad(x: number, z: number, minRank: number, keepHeading?: number) {
    const hit = roads.nearest(x, z, 1e6, minRank) ?? roads.nearest(x, z, 1e6);
    if (!hit) {
      car.place(x, 0, z, keepHeading ?? 0);
      return;
    }
    let heading = Math.atan2(hit.dx, -hit.dz);
    // Face the way the jeep was already pointing, and keep left.
    if (keepHeading !== undefined && Math.cos(heading - keepHeading) < 0) heading += Math.PI;
    const side = Math.min(hit.seg.halfWidth * 0.45, 2);
    const lx = -Math.cos(heading) * side, lz = -Math.sin(heading) * side;
    car.place(hit.x + lx, 0, hit.z + lz, heading);
    snapRender();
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
      if (car.flippedFor > 1.5 || curPos.y < -5) {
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
        chase.update(dt, car, renderPos, renderQuat);
      } else {
        // Start screen: slow orbit around the parked jeep.
        const a = now * 0.00012 + 0.6;
        chase.camera.position.set(renderPos.x + Math.sin(a) * 7.5, renderPos.y + 1.6, renderPos.z + Math.cos(a) * 7.5);
        chase.camera.lookAt(renderPos.x, renderPos.y + 0.2, renderPos.z);
      }
      env.follow(renderPos);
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
    car, input, perf, roads, renderer, scene, start,
    info: () => ({ ...perf.stats(), roadTriangles: roadMeshes.triangles, segs: roads.segs.length }),
  };
  if (params.has('autostart')) start();
  requestAnimationFrame(frame);
}

boot().catch((e) => {
  console.error(e);
  const btn = document.getElementById('startBtn');
  if (btn) btn.textContent = 'Could not start. See console.';
});
