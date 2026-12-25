import * as THREE from 'three';

/** Hazy blue-green: distant Wayanad hills fade toward this. */
export const HORIZON = new THREE.Color(0xc4d6d6);
const ZENITH = new THREE.Color(0x4f93cf);

export interface Environment {
  sun: THREE.DirectionalLight;
  /** Keep the shadow frustum and the sky centred on the player, and move the clouds. */
  follow(target: THREE.Vector3, time: number): void;
}

/**
 * Sky dome, sun, fill light and fog. `shadowReach` is the half-size in metres of the
 * square around the player that receives real shadows.
 */
export function buildEnvironment(scene: THREE.Scene, fog: { near: number; far: number }, shadowReach: number, shadowMap: number): Environment {
  scene.background = HORIZON;
  scene.fog = new THREE.Fog(HORIZON, fog.near, fog.far);

  const sunDir = new THREE.Vector3(0.5, 0.62, 0.42).normalize();
  const skyUniforms = {
    zenith: { value: ZENITH },
    horizon: { value: HORIZON },
    sunDir: { value: sunDir },
    uTime: { value: 0 },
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
        uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir; uniform float uTime;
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
          c += vec3(1.0, 0.85, 0.6) * (pow(s, 12.0) * 0.18 + pow(s, 900.0) * 2.0);
          // Clouds on a flat layer overhead: big soft monsoon-break cumulus, thinning to haze at the horizon.
          if (d.y > 0.015) {
            vec2 p = d.xz / (d.y + 0.12) * 1.5 + vec2(uTime * 0.006, uTime * 0.0025);
            float n = fbm(p) * 0.75 + fbm(p * 3.1 + 5.0) * 0.25;
            float cover = smoothstep(0.5, 0.74, n);
            float lit = 0.72 + 0.28 * smoothstep(0.55, 0.9, n) + 0.25 * pow(s, 6.0);
            vec3 cloud = mix(vec3(0.62, 0.67, 0.74), vec3(1.0, 0.99, 0.96), lit);
            c = mix(c, cloud, cover * smoothstep(0.015, 0.16, d.y) * 0.92);
          }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  sky.renderOrder = -100;
  sky.frustumCulled = false;
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x5f6a45, 1.3));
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
  const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  const up = new THREE.Vector3().crossVectors(sunDir, right).normalize();
  const snapped = new THREE.Vector3();

  return {
    sun,
    follow(target, time) {
      sky.position.set(target.x, target.y * 0.5, target.z);
      skyUniforms.uTime.value = time;
      const r = Math.round(target.dot(right) / texel) * texel, u = Math.round(target.dot(up) / texel) * texel;
      snapped.copy(sunDir).multiplyScalar(target.dot(sunDir)).addScaledVector(right, r).addScaledVector(up, u);
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(sunDir, sunDistance);
    },
  };
}
