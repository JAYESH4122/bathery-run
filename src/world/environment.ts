import * as THREE from 'three';
import { reflective, type Atmosphere } from '../atmosphere/atmosphere';

/** Hazy blue-green: distant Wayanad hills fade toward this. */
export const HORIZON = new THREE.Color(0xc4d6d6);
const ZENITH = new THREE.Color(0x4f93cf);

export interface Environment {
  sun: THREE.DirectionalLight;
  /** Keep the shadow frustum and the sky centred on the player, and move the clouds. */
  follow(target: THREE.Vector3, time: number, air: Atmosphere): void;
  /** Capture the sky as it is now for reflections. Costs a few milliseconds: call it rarely. */
  reflect(renderer: THREE.WebGLRenderer): void;
}

/**
 * Sky dome, sun, fill light and fog. `shadowReach` is the half-size in metres of the
 * square around the player that receives real shadows.
 */
export function buildEnvironment(scene: THREE.Scene, fog: { near: number; far: number }, shadowReach: number, shadowMap: number): Environment {
  const fogColor = HORIZON.clone();
  scene.background = fogColor;
  const sceneFog = (scene.fog = new THREE.Fog(fogColor, fog.near, fog.far));

  const sunDir = new THREE.Vector3(0.5, 0.62, 0.42).normalize();
  const skyUniforms = {
    zenith: { value: ZENITH.clone() },
    horizon: { value: HORIZON.clone() },
    sunDir: { value: new THREE.Vector3().copy(sunDir) },
    uGlow: { value: new THREE.Color(0) },
    uHaze: { value: fogColor },
    uTime: { value: 0 },
    uCover: { value: 0.3 },
    uRain: { value: 0 },
    uMist: { value: 0 },
    uDay: { value: 1 },
    uStars: { value: 0 },
    uFlash: { value: 0 },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(4500, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 uGlow; uniform vec3 uHaze;
        uniform float uTime; uniform float uCover; uniform float uRain; uniform float uMist; uniform float uDay; uniform float uStars; uniform float uFlash;
        varying vec3 vDir;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
        }
        float fbm(vec2 p) {
          float a = 0.5, s = 0.0;
          for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
          return s;
        }
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 c = mix(horizon, zenith, pow(h, 0.5));
          float s = max(dot(d, sunDir), 0.0);
          float clearSky = 1.0 - smoothstep(0.45, 1.0, uCover);
          // Dawn and dusk: a warm band along the horizon, strongest toward the sun.
          c += uGlow * (1.0 - smoothstep(0.0, 0.42, d.y)) * (0.35 + 0.65 * pow(s, 3.0));
          // The sun's disc and halo by day.
          c += vec3(1.0, 0.85, 0.6) * (pow(s, 12.0) * 0.18 + pow(s, 900.0) * 2.0) * clearSky * smoothstep(-0.06, 0.05, sunDir.y);
          // By night: stars, and a moon opposite where the sun went down.
          if (uStars > 0.01 && d.y > 0.0) {
            vec2 sp = d.xz / (d.y + 0.35) * 70.0;
            vec2 cell = floor(sp);
            float star = hash(cell);
            float twinkle = 0.7 + 0.3 * sin(uTime * 2.0 + star * 80.0);
            float pt = smoothstep(0.2, 0.0, length(fract(sp) - 0.5 - (vec2(hash(cell + 3.0), hash(cell + 7.0)) - 0.5) * 0.5));
            c += vec3(0.85, 0.9, 1.0) * step(0.955, star) * (0.4 + 0.6 * hash(cell + 11.0)) * pt * twinkle * uStars * smoothstep(0.0, 0.25, d.y);
          }
          vec3 moonDir = normalize(vec3(-sunDir.x, max(0.4, -sunDir.y), -sunDir.z));
          float m = max(dot(d, moonDir), 0.0);
          float moonUp = smoothstep(0.02, -0.12, sunDir.y) * clearSky;
          c += vec3(0.75, 0.82, 1.0) * (smoothstep(0.99955, 0.9997, m) * 0.9 + pow(m, 60.0) * 0.06) * moonUp;
          // Clouds on a flat layer overhead: soft cumulus that closes into a grey deck for rain.
          if (d.y > 0.015) {
            vec2 p = d.xz / (d.y + 0.12) * 1.5 + vec2(uTime * 0.006, uTime * 0.0025);
            float n = fbm(p) * 0.75 + fbm(p * 3.1 + 5.0) * 0.25;
            float edge = mix(0.66, 0.16, uCover);
            float cover = smoothstep(edge, edge + 0.24, n);
            float lit = 0.72 + 0.28 * smoothstep(0.55, 0.9, n) + 0.25 * pow(s, 6.0) * clearSky;
            vec3 cloud = mix(vec3(0.62, 0.67, 0.74), vec3(1.0, 0.99, 0.96), lit);
            // Heavier cloud is darker underneath; at night clouds are barely there.
            cloud *= mix(1.0, 0.5, uRain) * mix(1.0, 0.78, smoothstep(0.5, 1.0, uCover));
            cloud = cloud * (0.05 + 0.95 * uDay) + uGlow * 0.45 * lit + vec3(0.7, 0.75, 0.9) * uFlash * (0.4 + 0.6 * n);
            c = mix(c, cloud, cover * smoothstep(0.015, 0.16, d.y) * 0.92);
          }
          // Mist and rain swallow the sky from the horizon up.
          float veil = max(uMist, uRain * 0.6);
          c = mix(c, uHaze, veil * (1.0 - smoothstep(0.0, mix(0.25, 1.4, veil), d.y) * 0.75));
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  sky.renderOrder = -100;
  sky.frustumCulled = false;
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x5f6a45, 1.3);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d2, 2.3);
  const sunDistance = 140;
  sun.position.copy(sunDir).multiplyScalar(sunDistance);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMap, shadowMap);
  const c = sun.shadow.camera;
  c.left = c.bottom = -shadowReach;
  c.right = c.top = shadowReach;
  c.near = 10;
  c.far = sunDistance + 120;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = shadowReach > 20 ? 0.12 : 0.03;
  scene.add(sun, sun.target);

  // Snap the shadow frustum to whole texels so tree shadows don't shimmer as the jeep moves.
  const texel = (shadowReach * 2) / shadowMap;
  const right = new THREE.Vector3(), up = new THREE.Vector3();
  const snapped = new THREE.Vector3();
  const aim = (dir: THREE.Vector3) => {
    sunDir.copy(dir);
    right.crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
    up.crossVectors(sunDir, right).normalize();
  };
  aim(sunDir);

  // The same sky, alone in its own scene, for capturing reflections.
  const mirrorScene = new THREE.Scene();
  const mirrorSky = new THREE.Mesh(sky.geometry, sky.material);
  mirrorScene.add(mirrorSky);
  let pmrem: THREE.PMREMGenerator | null = null;
  let mirror: THREE.WebGLRenderTarget | null = null;

  return {
    sun,
    reflect(renderer) {
      pmrem ??= new THREE.PMREMGenerator(renderer);
      const next = pmrem.fromScene(mirrorScene, 0.02, 1, 10000);
      for (const m of reflective) m.envMap = next.texture;
      mirror?.dispose();
      mirror = next;
    },
    follow(target, time, air) {
      for (const m of reflective) m.envMapIntensity = 0.3 + 0.7 * air.day;
      sky.position.set(target.x, target.y * 0.5, target.z);
      const u = skyUniforms;
      u.uTime.value = time;
      u.zenith.value.copy(air.zenith);
      u.horizon.value.copy(air.horizon);
      u.sunDir.value.copy(air.sunDir);
      u.uGlow.value.copy(air.glow);
      u.uCover.value = air.cover;
      u.uRain.value = air.rain;
      u.uMist.value = air.mist;
      u.uDay.value = air.day;
      u.uStars.value = air.stars;
      u.uFlash.value = air.flash;
      fogColor.copy(air.fogColor);
      sceneFog.color.copy(air.fogColor);
      // Mist closes the view to the same distance whatever the detail preset.
      sceneFog.near = fog.near + (3 - fog.near) * air.haze;
      sceneFog.far = (fog.far + (210 - fog.far) * air.haze) * (1 - 0.55 * air.rain);
      hemi.color.copy(air.hemiSky);
      hemi.groundColor.copy(air.hemiGround);
      hemi.intensity = air.hemiIntensity;
      sun.color.copy(air.lightColor);
      sun.intensity = air.lightIntensity;
      // Shadows turn in small steps: moving the light every frame would make them crawl.
      if (sunDir.dot(air.lightDir) < 0.99996) aim(air.lightDir);
      const r = Math.round(target.dot(right) / texel) * texel, v = Math.round(target.dot(up) / texel) * texel;
      snapped.copy(sunDir).multiplyScalar(target.dot(sunDir)).addScaledVector(right, r).addScaledVector(up, v);
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(sunDir, sunDistance);
    },
  };
}
