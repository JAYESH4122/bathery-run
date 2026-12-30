import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { atmo, Atmosphere, type WeatherKind } from './atmosphere/atmosphere';
import { Rain } from './atmosphere/rain';
import { buildStreetLamps, setLightView, VehicleLights } from './atmosphere/lights';
import { Ambience } from './audio/ambience';
import { EngineAudio } from './audio/engineAudio';
import { Mixer } from './audio/mixer';
import { Music } from './audio/music';
import { Sfx } from './audio/sfx';
import { CAMERA, ChaseCamera } from './camera/chaseCamera';
import { Perf } from './core/perf';
import { Input } from './input/input';
import { MissionMarkers } from './mission/markers';
import { Progress } from './game/progress';
import { buildJobs, CATALOGUE, DELIVERIES, resolveStop, type Job } from './mission/jobs';
import { PLACES, type MissionHost } from './mission/payasamRun';
import { Onboarding } from './ui/onboarding';
import { Pedestrians } from './traffic/pedestrians';
import { Traffic } from './traffic/traffic';
import { Hud } from './ui/hud';
import { Minimap } from './ui/minimap';
import { Landmarks } from './world/landmarks';
import { vehicleKinds } from './traffic/models';
import { MissionUi } from './ui/missionUi';
import { JEEP, setWetness } from './vehicle/config';
import { VehicleEffects } from './vehicle/effects';
import { JeepModel } from './vehicle/jeepModel';
import { Vehicle } from './vehicle/vehicle';
import { Post } from './render/post';
import { buildEnvironment } from './world/environment';
import { buildFootpaths } from './world/footpaths';
import { Land } from './world/land';
import { buildRoadMeshes } from './world/roadMesh';
import { RoadNetwork } from './world/roads';
import { RoadGraph } from './world/routing';
import { Terrain } from './world/terrain';
import { Town } from './world/town';
import { buildSignAtlas, townMaterial, wireMaterial } from './world/townMaterial';
import { Grass } from './world/grass';
import { loadGroundTextures } from './world/groundTextures';
import { treeUniforms } from './world/vegetation';

const WATER_DEEP = new THREE.Color(0x2f5b52);
/** What to say the first time a load suffers, by job. */
const SPILL_HINTS: Record<string, string> = {
  matchday: 'The bags are sliding about! Smoother through the corners.',
  eggs: 'That one cost some eggs. Slow down for the rough bits.',
  lastbus: 'She is holding on tight. Gentler on the pedals and the wheel.',
};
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
  // Counted per frame, not per pass, so the numbers stay honest with the film pipeline on.
  renderer.info.autoReset = false;

  // Two detail levels. Phones (or ?low) see less far and grow fewer trees; ?high forces the full view.
  // What the player has done and how they like the game set up, kept in this browser.
  let store: Storage | null = null;
  try {
    store = window.localStorage;
  } catch {
    // Storage switched off: the game still runs, it just forgets.
  }
  const progress = new Progress(store, CATALOGUE, matchMedia('(prefers-reduced-motion: reduce)').matches);
  const quality = progress.settings.quality;
  const low = params.has('low') || (!params.has('high') && (quality === 'low' || (quality === 'auto' && coarse)));
  const view = low
    ? { radius: 448, treeRadius: 230, treeDensity: 0.55, traffic: 12, people: 14, fog: { near: 140, far: 1500 }, shadowReach: 10, shadowMap: 1024 }
    : { radius: 896, treeRadius: 380, treeDensity: 1, traffic: 26, people: 34, fog: { near: 300, far: 2800 }, shadowReach: 48, shadowMap: 2048 };

  const [, roads] = await Promise.all([RAPIER.init(), RoadNetwork.load('./world/roads.json')]);
  const land = await Land.load('./world/', roads);
  const [town, signs] = await Promise.all([Town.load('./world/', land), buildSignAtlas(low ? 512 : 1024)]);
  land.blocked = (x, z) => town.inside(x, z, 1.2) || landmarks.inside(x, z, 1);

  // ---- Physics world: the ground arrives tile by tile from the terrain ----
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = PHYSICS_DT;
  const car = new Vehicle(RAPIER, world, JEEP);
  car.setGroundQuery(land.ground);

  // ---- Scene ----
  const scene = new THREE.Scene();
  const env = buildEnvironment(scene, view.fog, view.shadowReach, view.shadowMap);
  // A misty early morning that clears as you set off, unless the address bar says otherwise.
  const air = new Atmosphere(params.has('time') ? Number(params.get("time")) || 0 : 10.2);
  const askedWeather = params.get('weather') as WeatherKind | null;
  if (askedWeather && ['clear', 'mist', 'rain'].includes(askedWeather)) {
    air.mode = askedWeather;
    air.setWeather(askedWeather, true);
  } else {
    air.setWeather('mist', true);
    air.setWeather('clear');
  }
  if (params.has('time')) air.dayMinutes = 0;
  const nextTime = () => {
    // Step to the next of a few good hours.
    const stops = [6.2, 9, 13, 17.6, 18.7, 21, 2];
    air.hour = stops.find((h) => h > air.hour + 0.2) ?? stops[0];
    return air.clock;
  };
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
  chase.sight = (ax, az, bx, bz, y) => Math.min(town.clearAlong(ax, az, bx, bz, y), landmarks.clearAlong(ax, az, bx, bz, y));
  const groundAt = (x: number, z: number) => land.groundAt(x, z);

  const input = new Input($('touch'));
  const hud = new Hud(car, roads, input);
  hud.place = (x, z) => {
    const site = landmarks.near(x, z, 25);
    // The first time past a landmark is a discovery.
    if (site && running && progress.visit(site.id)) hud.toast(`Landmark found: ${site.name} · ${progress.data.landmarks.length} of ${landmarks.sites.length}`, 4);
    return site?.name ?? '';
  };
  hud.datum = land.datum;
  const mixer = new Mixer();
  const audio = new EngineAudio(mixer);
  const ambience = new Ambience(mixer);
  const sfx = new Sfx(mixer);
  const music = new Music(mixer);

  // ---- Landmarks: always present, each on its own levelled plot ----
  const landmarks = new Landmarks(land, { rapier: RAPIER, world }, vehicleKinds().find((k) => k.id === 'bus')?.geometry);
  scene.add(landmarks.group);

  // ---- The job ----
  const graph = new RoadGraph(roads);
  const markers = new MissionMarkers(land, RAPIER, world);
  scene.add(markers.group);

  // ---- Other people: traffic on the left, walkers on the verges ----
  const traffic = new Traffic(land, graph, { count: view.traffic, stops: town.meta.stops }, RAPIER, world);
  scene.add(traffic.group);
  const urban = (x: number, z: number) => land.zoneAt(x, z) === 3 || Math.hypot(x, z) < 500;
  const footpaths = buildFootpaths(land, urban, (x, z) => town.inside(x, z, 0.1) || landmarks.inside(x, z, 0.5), fade);
  scene.add(footpaths.group);
  const rain = new Rain(low ? 1600 : 4200);
  scene.add(rain.mesh);
  const rainLight = new THREE.Color();
  const lamps = buildStreetLamps(land, town.lampPosts());
  const carLights = new VehicleLights(land, view.traffic + 2);
  scene.add(lamps, carLights.group);
  const lit: { x: number; y: number; z: number; heading: number; length: number; width: number }[] = [];
  const grass = new Grass(land, { ...(low ? { spacing: 1.5, near: 20, far: 32 } : { spacing: 0.8, near: 40, far: 58 }), blocked: (x, z) => town.inside(x, z, 0.3) || landmarks.inside(x, z, 0.2) });
  scene.add(grass.group);
  const people = new Pedestrians(land, graph, { count: view.people, blocked: (x, z) => town.inside(x, z, 0.35) || landmarks.inside(x, z, 0.6), busy: urban });
  scene.add(people.mesh);
  // People waiting at the bus shelters, and the two who are waiting for you.
  town.shelters.forEach(([x, z, bx, bz], i) => {
    for (let k = 0; k < 1 + (i % 3); k++) people.addStanding(x + bx * 0.25 - bz * (k - 0.8) * 0.75, z + bz * 0.25 + bx * (k - 0.8) * 0.75, Math.atan2(-bx, bz) + (k - 1) * 0.5);
  });
  // Passengers at the bus stand, in ones and twos along the platform.
  landmarks.waiting.forEach(([x, z, h], i) => {
    if (i % 4 === 3) return;
    people.addStanding(x, z, h + ((i * 7) % 5 - 2) * 0.25);
    if (i % 3 === 0) people.addStanding(x + 0.7, z + 0.3, h + 0.6);
  });
  for (const place of [PLACES.pickup, PLACES.hall]) {
    const hit = roads.nearest(place.x, place.z, 60)!;
    const d = Math.hypot(place.shopX - hit.x, place.shopZ - hit.z) || 1;
    const ux = (place.shopX - hit.x) / d, uz = (place.shopZ - hit.z) / d, off = hit.seg.halfWidth + 1.3;
    people.addStanding(hit.x + ux * off, hit.z + uz * off, Math.atan2(-ux, uz));
  }
  // Someone waiting at each job's stops (the bus stations have their own crowd).
  for (const d of DELIVERIES) for (const stop of [d.pickup, d.drop]) {
    if ('site' in stop && stop.site !== 'stadium') continue;
    const p = resolveStop(graph, land.sites, stop), hit = roads.nearest(p.x, p.z, 30)!;
    const dd = Math.hypot(p.x - hit.x, p.z - hit.z) || 1, ux = (p.x - hit.x) / dd, uz = (p.z - hit.z) / dd, off = hit.seg.halfWidth + 1.3;
    people.addStanding(hit.x + ux * off, hit.z + uz * off, Math.atan2(-ux, uz));
  }
  const missionUi = new MissionUi();
  let minimap: Minimap | null = null;
  let goal: { x: number; z: number } | null = null;
  const host: MissionHost = {
    say: (lines) => {
      if (lines[0]?.phone) sfx.phone();
      missionUi.say(lines);
    },
    objective: (text) => {
      sfx.tick();
      missionUi.objective(text);
    },
    target: (t) => {
      goal = t;
      markers.target(t);
      if (minimap) minimap.target = t;
    },
    route: (r) => {
      if (minimap) minimap.route = r;
    },
    tree: (t) => {
      markers.fallenTree(t);
      if (t) traffic.clearSegment(graph.indexOf(roads.nearest(t.x, t.z, 40)!.seg));
      if (minimap) minimap.block = t;
    },
    finished: (r) => {
      const old = progress.best(r.jobId), before = old ? { ...old } : null;
      const out = progress.record(r);
      const news: string[] = [];
      if (out.best) news.push('A new best.');
      if (out.gained > 0) news.push(`+${out.gained} ★ reputation.`);
      if (out.rank) news.push(`You are now: ${out.rank}.`);
      for (const title of out.unlocked) news.push(`New job on the board: ${title}.`);
      // Let the last moment land before the card comes up.
      setTimeout(() => {
        ending = true;
        audio.hush = true;
        sfx.sting(r.stars > 0);
        missionUi.showResult(r, news, before, {
          again: () => restartJob(true),
          roam: () => {
            resume();
            hud.toast('The town is yours. Pause for the job board.', 4);
          },
          jobs: () => {
            resume();
            openJobs();
          },
        });
      }, 900);
    },
    setting: (st) => {
      if (st) {
        // A job at a set hour: remember how things were, to put them back afterwards.
        weatherBefore ??= { hour: air.hour, dayMinutes: air.dayMinutes, mode: air.mode };
        air.hour = st.hour;
        air.dayMinutes = 0;
        air.mode = st.weather;
        air.setWeather(st.weather, true);
      } else if (weatherBefore) restoreDue = true;
    },
  };
  let weatherBefore: { hour: number; dayMinutes: number; mode: typeof air.mode } | null = null;
  let restoreDue = false;
  /** Put the hour and weather back after a job that set its own, once the screen is covered. */
  function settle() {
    if (!restoreDue || !weatherBefore) return;
    air.hour = weatherBefore.hour;
    air.dayMinutes = weatherBefore.dayMinutes;
    air.mode = weatherBefore.mode;
    air.setWeather(air.mode === 'auto' ? 'clear' : air.mode, true);
    weatherBefore = null;
    restoreDue = false;
  }
  const jobs = buildJobs(graph, land.sites, host);
  let mission: Job = jobs[0];
  function resume() {
    ending = false;
    audio.hush = false;
    settle();
    last = performance.now();
  }
  let ending = false;
  /** Take the current job again: from wherever the jeep is, or (a retry) already loaded at the pickup. */
  function restartJob(fromPickup = false) {
    mission.clear();
    resume();
    mission.relax = progress.settings.relaxedTimers ? 1.5 : 1;
    if (fromPickup) {
      traffic.clear();
      const p = mission.pickupPoint, d = mission.dropPoint, hit = roads.nearest(p.x, p.z, 60)!;
      // Face the way the guide line will lead.
      const route = graph.route(p.x, p.z, d.x, d.z);
      let heading = Math.atan2(hit.dx, -hit.dz);
      if (route && route.pts.length > 3 && (route.pts[2] - route.pts[0]) * hit.dx + (route.pts[3] - route.pts[1]) * hit.dz < 0) heading += Math.PI;
      setDown(p.x, p.z, heading);
      traffic.populate(curPos.x, curPos.z);
    }
    mission.start(fromPickup);
    hinted.spill = hinted.minute = hinted.late = false;
    last = performance.now();
  }
  /** Drop whatever is on and take another job from the board. */
  function takeJob(id: string) {
    const job = jobs.find((j) => j.info.id === id);
    if (!job || !progress.unlocked(id)) return;
    mission.clear();
    missionUi.hush();
    mission = job;
    restartJob(false);
  }
  const hinted = { spill: false, minute: false, late: false };
  let lastHit = 0;
  let lastPhase = 'idle';
  const look = new THREE.Vector3();
  air.onThunder = (delay) => ambience.thunder(delay);
  const perf = new Perf($('perf'), renderer);
  if (coarse) {
    input.device = 'touch';
  }

  // The film pipeline: full preset only, and `?post=0` turns it off.
  let post: Post | null = null;
  let lastSkyKey = -1, lastReflect = -1e9;
  function draw() {
    if (post) post.render(clock, air.night, air.wet);
    else renderer.render(scene, chase.camera);
  }

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    post?.setSize(w, h, pixelRatio);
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
    traffic.clearAround(hit.x, hit.z, 12);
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
    if (!p) for (const id of ['jobs', 'settings', 'credits']) $(id).hidden = true;
    if (p) showSettings();
    mixer.suspend(p);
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
    if (a === 'mute') hud.toast(mixer.toggleMute() ? 'Sound off' : 'Sound on', 1.2);
    if (a === 'time') hud.toast(`Time: ${nextTime()}`, 1.4);
    if (a === 'weather') hud.toast(`Weather: ${air.cycleMode() === 'auto' ? 'as it comes' : air.mode}`, 1.4);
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
    const v = car.body.linvel();
    motion.x = curPos.x; motion.z = curPos.z; motion.vx = v.x; motion.vy = v.y; motion.vz = v.z;
    mission.update(PHYSICS_DT, motion);
  }
  const motion = { x: 0, z: 0, vx: 0, vy: 0, vz: 0 };

  function frame(now: number) {
    requestAnimationFrame(frame);
    const frameMs = now - last;
    last = now;
    const dt = Math.min(frameMs / 1000, 0.1);
    let physicsMs = 0;

    input.update();
    if (running && !paused && !ending) {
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
    // Lamps come on at dusk and in heavy rain.
    const lampsOn = Math.min(1, Math.max(air.lamps, air.rain > 0.4 ? 0.6 : 0));
    jeep.update(renderPos, renderQuat, braking || input.state.handbrake, lampsOn);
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
      air.update(running ? dt : 0);
      setWetness(air.wet);
      effects.wet = air.wet;
      {
        const v = car.body.linvel();
        rainLight.setRGB(0.75, 0.8, 0.86).multiplyScalar(0.3 + 0.7 * air.day + air.flash);
        rain.update(clock, chase.camera.position, air.rain, rainLight, v.x, v.z);
      }
      env.follow(renderPos, clock, air);
      water.material.uniforms.uTime.value = clock;
      // Water shows the sky it is under.
      water.material.uniforms.uSky.value.copy(atmo.uSky.value);
      water.material.uniforms.uDeep.value.copy(WATER_DEEP).multiplyScalar(0.12 + 0.88 * air.day);
      effects.setLight(0.22 + 0.78 * air.day);
      treeUniforms.uTime.value = clock;
      treeUniforms.uTreeCam.value.copy(chase.camera.position);
      // New ground is built a little at a time so a fast drive never stalls a frame.
      terrain.update(renderPos.x, renderPos.z, 3);
      grass.update(chase.camera.position, clock, 1);
      roadMeshes.cull(renderPos.x, renderPos.z, fade.value.y);
      // Water dissolves at the same distance as the roads: skip the chunks beyond it.
      for (const m of [...water.group.children, ...footpaths.group.children] as THREE.Mesh[]) {
        const bs = m.geometry.boundingSphere!;
        m.visible = Math.hypot(bs.center.x - renderPos.x, bs.center.z - renderPos.z) < fade.value.y + bs.radius;
      }
      effects.setViewport(renderer.domElement.height, chase.camera.fov);
      setLightView(renderer.domElement.height, chase.camera.fov, Math.max(air.mist, air.rain * 0.5));
      lamps.visible = air.lamps > 0.01;
      lit.length = 0;
      for (const v of traffic.vehicles) {
        const k = traffic.kinds[v.kind];
        lit.push({ x: v.x, y: v.y, z: v.z, heading: v.heading, length: k.length, width: k.width });
      }
      carLights.update(lit, lampsOn);
      markers.update(dt);
      if (running && !ending) {
        traffic.update(dt, renderPos.x, renderPos.z, car.speed);
        people.update(dt, renderPos.x, renderPos.z, car.speed);
      }
      if (running && mission.carrying) {
        // Make a spill visible, and say the important things once.
        const slosh = mission.cargo.slosh;
        const payasam = mission.info.id === 'payasam';
        // A bump that costs something is heard as well as seen.
        if (mission.cargo.hit > 0.99 && lastHit < 0.6) sfx.thunk();
        lastHit = mission.cargo.hit;
        if (mission.cargo.strain > 1) {
          if (payasam && slosh > 1) {
            effects.slop(Math.min(1, slosh - 1));
            sfx.splash(Math.min(1, slosh - 1));
          }
          if (!hinted.spill) {
            hinted.spill = true;
            hud.toast(payasam ? "It's going over the side! Ease off: brake early, turn gently." : SPILL_HINTS[mission.info.id] ?? 'Easy! Brake early, turn gently.', 4);
          }
        }
        if (!hinted.minute && mission.timeLeft < 60) {
          hinted.minute = true;
          hud.toast(payasam ? 'One minute to lunch' : 'One minute left', 3);
        }
        if (!hinted.late && mission.timeLeft < 0) {
          hinted.late = true;
          hud.toast(payasam ? 'Lunch has started. There may still be time for payasam.' : 'You are late. It may still be worth getting there.', 4);
        }
      }
      if (running) {
        const goalDistance = goal ? Math.hypot(goal.x - renderPos.x, goal.z - renderPos.z) : null;
        missionUi.update(dt, mission, goalDistance);
        if (!ending) coach.update(dt, { speed: car.speed, steer: input.state.steer, brake: input.state.brake, throttle: input.state.throttle, handbrake: input.state.handbrake, goalDistance, device: input.device });
        minimap?.update(renderPos.x, renderPos.z, car.heading, traffic.dots, traffic.vehicles.length);
        hud.update(dt);
        audio.wet = air.wet;
        audio.update(car);
        // Horns: placed left or right of the camera, quieter with distance.
        for (const h of traffic.honks) {
          const dx = h.x - chase.camera.position.x, dz = h.z - chase.camera.position.z, d = Math.hypot(dx, dz) || 1;
          chase.camera.getWorldDirection(look);
          sfx.horn(h.kind, (dx * -look.z + dz * look.x) / d, d);
        }
        traffic.honks.length = 0;
        if (mission.phase !== lastPhase) {
          if (mission.phase === 'loading' || mission.phase === 'unloading' || (lastPhase === 'loading' && mission.phase === 'deliver')) sfx.thunk();
          lastPhase = mission.phase;
        }
        let near = 0;
        for (const v of traffic.vehicles) near += (v.speed / 12) / (1 + ((v.x - renderPos.x) ** 2 + (v.z - renderPos.z) ** 2) / 90);
        ambience.update(dt, { rain: air.rain, day: air.day, night: air.night, wet: air.wet, town: urban(renderPos.x, renderPos.z) ? 1 : 0, traffic: near });
        music.level = ending ? 0.7 : 1;
        music.update({ night: air.night, rain: air.rain, urgency: mission.carrying ? (mission.timeLeft < 60 ? 2 : 1) : 0 });
      }
    }
    // Reflections follow the sky: refreshed when the light has changed enough to notice.
    const skyKey = Math.round(air.hour * 6) + Math.round(air.cover * 8) * 1000 + Math.round(air.rain * 4) * 100000;
    if (skyKey !== lastSkyKey && now - lastReflect > 1500) {
      lastSkyKey = skyKey;
      lastReflect = now;
      env.reflect(renderer);
    }
    renderer.info.reset();
    draw();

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
        // Resizing clears the canvas: redraw now or the screen blinks blank for a frame.
        draw();
        slowWindows = 0;
      } else if (fastWindows >= 6 && pixelRatio < maxRatio) {
        pixelRatio = Math.min(maxRatio, pixelRatio + 0.1);
        renderer.setPixelRatio(pixelRatio);
        resize();
        // Resizing clears the canvas: redraw now or the screen blinks blank for a frame.
        draw();
        fastWindows = 0;
      }
    }
  }

  if (!low && params.get('post') !== '0') {
    post = new Post(renderer, scene, chase.camera);
    resize();
  }

  // ---- Screens ----
  const startBtn = $<HTMLButtonElement>('startBtn');
  // Lay out all the land around the start before the first frame, a slice at a time.
  startBtn.textContent = 'Laying out the land…';
  await loadGroundTextures(Math.min(8, renderer.capabilities.getMaxAnisotropy())).catch(() => undefined);
  while (terrain.update(curPos.x, curPos.z, 14) > 0) await new Promise((r) => setTimeout(r, 0));
  while (grass.update(curPos, 0, 4) > 0) await new Promise((r) => setTimeout(r, 0));
  startBtn.disabled = false;
  startBtn.textContent = progress.started ? 'Continue' : 'Start driving';
  startBtn.focus();
  const coach = new Onboarding($('coach'), () => progress.tutorialDone());
  const baseCamera = { shake: CAMERA.shake, fovBoost: CAMERA.fovBoost };
  /** Make the game match the saved settings. */
  function applySettings() {
    const st = progress.settings;
    document.body.classList.toggle('big-text', st.largeText);
    document.body.classList.toggle('contrast', st.highContrast);
    CAMERA.shake = st.reduceMotion ? 0 : baseCamera.shake;
    CAMERA.fovBoost = st.reduceMotion ? 0 : baseCamera.fovBoost;
    missionUi.talkScale = st.slowTalk ? 1.6 : 1;
    // Timers change for the next job taken, not under a job already running.
    if (!mission.carrying) mission.relax = st.relaxedTimers ? 1.5 : 1;
  }
  applySettings();

  const rupees = (n: number) => `₹${n.toLocaleString('en-IN')}`;
  const tallyText = () => `★ ${progress.stars} of ${progress.maxStars} · ${rupees(progress.data.rupees)} earned · ${progress.data.landmarks.length} of ${landmarks.sites.length} landmarks found`;
  function refreshStart() {
    const back = progress.started;
    $('saveLine').hidden = !back;
    $('saveLine').textContent = back ? `Welcome back. ${progress.rank} · ${tallyText()}` : '';
    $('newGame').hidden = !back;
    if (!startBtn.disabled) startBtn.textContent = back ? 'Continue' : 'Start driving';
  }
  refreshStart();
  const start = () => {
    if (running) return;
    const first = !progress.started;
    running = true;
    $('start').hidden = true;
    hud.show();
    $('touch').hidden = input.device !== 'touch';
    document.body.classList.toggle('touch', input.device === 'touch');
    if (mixer.start()) {
      audio.start();
      ambience.start();
      music.start();
    }
    chase.snap();
    minimap = new Minimap($<HTMLCanvasElement>('minimap'), land);
    minimap.places = landmarks.sites;
    traffic.populate(curPos.x, curPos.z);
    people.populate(curPos.x, curPos.z);
    if (first || params.has('autostart')) {
      mission = jobs[0];
      restartJob(false);
      if (!progress.data.tutorial && !params.has('autostart')) coach.begin();
    } else openJobs();
    last = performance.now();
  };
  startBtn.addEventListener('click', start);
  // Confirm by asking twice: the first click only re-labels the button.
  const confirmTwice = (btn: HTMLButtonElement, question: string, act: () => void) => {
    const label = btn.textContent ?? '';
    let armed = false;
    btn.addEventListener('click', () => {
      if (!armed) {
        armed = true;
        btn.textContent = question;
        setTimeout(() => {
          armed = false;
          btn.textContent = label;
        }, 5000);
        return;
      }
      armed = false;
      btn.textContent = label;
      act();
    });
  };
  const wipe = () => {
    mission.clear();
    missionUi.hush();
    coach.stop();
    mission = jobs[0];
    progress.reset();
    refreshStart();
    showOptions();
  };
  confirmTwice($<HTMLButtonElement>('newGame'), 'Erase progress and start again?', () => {
    wipe();
    start();
  });

  // Screens that open over another and go back to it.
  const parent: Record<string, HTMLElement> = {};
  const openOver = (id: string, from: HTMLElement) => {
    parent[id] = from;
    from.hidden = true;
    $(id).hidden = false;
    $(id).querySelector<HTMLElement>('button:not(:disabled), input')?.focus();
  };
  const goBack = (id: string) => {
    $(id).hidden = true;
    (parent[id] ?? $('pause')).hidden = false;
  };
  $('creditsBtn').addEventListener('click', () => openOver('credits', $('start')));
  $('pauseCredits').addEventListener('click', () => openOver('credits', $('pause')));
  $('creditsBack').addEventListener('click', () => goBack('credits'));

  // ---- Job board ----
  function renderJobs() {
    $('rankTitle').textContent = progress.rank;
    const next = progress.nextRank;
    $('tally').textContent = tallyText();
    if (next) {
      const more = document.createElement('span');
      more.textContent = ` · ${next.stars - progress.stars} ★ to “${next.title}”`;
      $('tally').append(more);
    }
    $('jobList').replaceChildren(...CATALOGUE.map((j) => {
      const li = document.createElement('li'), open = progress.unlocked(j.id), best = progress.best(j.id), current = mission.info.id === j.id && mission.active;
      li.className = open ? (current ? 'current' : '') : 'locked';
      const h = document.createElement('h3'), who = document.createElement('small'), p = document.createElement('p'), b = document.createElement('div'), btn = document.createElement('button');
      h.textContent = j.title;
      who.textContent = open ? j.giver : 'Not yet offered';
      h.append(who);
      p.textContent = open ? j.blurb : `People need to know your jeep first: ${j.needs} ★ reputation.`;
      b.className = 'best';
      if (best && best.stars > 0) {
        const stars = document.createElement('i');
        stars.textContent = '★'.repeat(best.stars) + '☆'.repeat(3 - best.stars);
        stars.setAttribute('aria-label', `${best.stars} of 3 stars`);
        b.append('Best: ', stars, ` ${best.cargo}%`);
      } else if (open) b.textContent = best ? 'Not delivered yet' : 'Not tried yet';
      btn.textContent = !open ? `Needs ${j.needs} ★` : current ? 'Start over' : 'Take job';
      btn.disabled = !open;
      btn.addEventListener('click', () => {
        setPaused(false);
        takeJob(j.id);
      });
      li.append(h, p, b, btn);
      return li;
    }));
  }
  function openJobs() {
    if (!paused) setPaused(true);
    renderJobs();
    openOver('jobs', $('pause'));
  }
  $('pauseJobs').addEventListener('click', openJobs);
  $('jobsBack').addEventListener('click', () => goBack('jobs'));

  // ---- Settings ----
  const QUALITY = { auto: 'Automatic', low: 'Lighter', high: 'Full' } as const;
  const toggles = { optMotion: 'reduceMotion', optText: 'largeText', optContrast: 'highContrast', optTimers: 'relaxedTimers', optTalk: 'slowTalk' } as const;
  function showOptions() {
    $('setQuality').textContent = QUALITY[progress.settings.quality];
    $('qualityNote').textContent = progress.settings.quality === quality ? 'Lighter suits phones and older laptops.' : 'Takes effect the next time the game loads.';
    for (const [id, key] of Object.entries(toggles)) $<HTMLInputElement>(id).checked = progress.settings[key];
    $('saveNote').textContent = progress.unsaved
      ? 'This browser is not letting the game save, so progress lasts only until the page closes.'
      : progress.started ? `Saved in this browser: ${progress.rank}. ${tallyText()}.` : 'Nothing saved yet. Progress is kept in this browser as you play.';
  }
  $('setQuality').addEventListener('click', () => {
    const order = ['auto', 'low', 'high'] as const;
    progress.set('quality', order[(order.indexOf(progress.settings.quality) + 1) % order.length]);
    showOptions();
  });
  for (const [id, key] of Object.entries(toggles)) {
    $<HTMLInputElement>(id).addEventListener('change', (e) => {
      progress.set(key, (e.target as HTMLInputElement).checked);
      applySettings();
    });
  }
  $('replayTips').addEventListener('click', () => {
    coach.begin();
    $('replayTips').textContent = 'The tips will show as you drive';
  });
  confirmTwice($<HTMLButtonElement>('resetProgress'), 'Erase jobs, money and discoveries?', wipe);
  const openSettings = (from: HTMLElement) => {
    $('replayTips').textContent = 'Show the driving tips again';
    showOptions();
    openOver('settings', from);
  };
  $('startSettings').addEventListener('click', () => openSettings($('start')));
  $('pauseSettings').addEventListener('click', () => openSettings($('pause')));
  $('settingsBack').addEventListener('click', () => {
    refreshStart();
    goBack('settings');
  });

  // Pause menu settings.
  const volSound = $<HTMLInputElement>('volSound'), volMusic = $<HTMLInputElement>('volMusic');
  const showSettings = () => {
    volSound.value = String(Math.round(mixer.volume.sound * 100));
    volMusic.value = String(Math.round(mixer.volume.music * 100));
    $('setTime').textContent = air.clock;
    $('setWeather').textContent = air.mode === 'auto' ? 'As it comes' : air.mode;
    $('restartJob').hidden = !mission.active;
  };
  volSound.addEventListener('input', () => mixer.setVolume('sound', Number(volSound.value) / 100));
  volMusic.addEventListener('input', () => mixer.setVolume('music', Number(volMusic.value) / 100));
  const refresh = () => {
    // The world is frozen while paused: nudge one frame through so the change can be seen.
    air.update(0);
    env.follow(renderPos, clock, air);
    draw();
    showSettings();
  };
  $('setTime').addEventListener('click', () => {
    nextTime();
    refresh();
  });
  $('setWeather').addEventListener('click', () => {
    air.cycleMode();
    if (air.mode !== 'auto') air.setWeather(air.mode, true);
    refresh();
  });
  $('resumeBtn').addEventListener('click', () => setPaused(false));
  $('restartJob').addEventListener('click', () => {
    const loaded = mission.carrying;
    setPaused(false);
    restartJob(loaded);
  });

  if (params.has('tune')) void import('./ui/tuning').then((m) => m.openTuning(car));
  if (params.has('perf')) perf.toggle();

  // Hook for automated checks and replays.
  (window as unknown as Record<string, unknown>).__bathery = {
    car, input, perf, roads, land, terrain, town, graph, traffic, progress, jobs, takeJob, coach,
    get mission() {
      return mission;
    }, people, renderer, scene, start, chase, setDown, debug, air,
    info: () => ({
      ...perf.stats(), roadTriangles: roadMeshes.triangles, waterTriangles: water.triangles, segs: roads.segs.length,
      tiles: terrain.tileCount, treeTriangles: terrain.treeTriangles, worstBuildMs: terrain.worstBuildMs, footpathMetres: Math.round(footpaths.metres), footpathTriangles: footpaths.triangles, townTriangles: terrain.townTriangles, buildings: terrain.buildings,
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
