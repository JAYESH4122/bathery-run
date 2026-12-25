import * as THREE from 'three';
import { ORDER } from './roadMesh';

export const HORIZON = new THREE.Color(0xd9e2d0);
const ZENITH = new THREE.Color(0x5c9bd1);
const GROUND_A = new THREE.Color(0x6f8f4e);
const GROUND_B = new THREE.Color(0x86994f);
const GROUND_OUT = new THREE.Color(0x55693f);

export interface Environment {
  sun: THREE.DirectionalLight;
  /** Keep the shadow frustum and the sky centred on the player. */
  follow(target: THREE.Vector3): void;
}

export function buildEnvironment(scene: THREE.Scene, bounds: { minX: number; minZ: number; maxX: number; maxZ: number }, shadows: boolean): Environment {
  scene.background = HORIZON;
  scene.fog = new THREE.Fog(HORIZON, 350, 2200);

  // Sky dome: simple vertical gradient with a warm band near the sun.
  const sunDir = new THREE.Vector3(0.5, 0.66, 0.42).normalize();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(4000, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        zenith: { value: ZENITH },
        horizon: { value: HORIZON },
        sunDir: { value: sunDir },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 zenith; uniform vec3 horizon; uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 c = mix(horizon, zenith, pow(h, 0.55));
          float s = max(dot(d, sunDir), 0.0);
          c += vec3(1.0, 0.82, 0.55) * (pow(s, 24.0) * 0.25 + pow(s, 700.0) * 1.5);
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  sky.renderOrder = -100;
  sky.frustumCulled = false;
  scene.add(sky);

  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x6b6a4a, 1.25));
  const sun = new THREE.DirectionalLight(0xfff1d6, 2.3);
  sun.position.copy(sunDir).multiplyScalar(60);
  if (shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const c = sun.shadow.camera;
    c.left = c.bottom = -9;
    c.right = c.top = 9;
    c.near = 10;
    c.far = 120;
    sun.shadow.bias = -0.0008;
    sun.shadow.normalBias = 0.03;
  }
  scene.add(sun, sun.target);

  // Flat ground. No textures: a procedural grid and colour drift give the eye something to track.
  const groundMat = new THREE.MeshLambertMaterial({ color: 0xffffff, depthWrite: false, depthTest: false });
  groundMat.onBeforeCompile = (shader) => {
    shader.uniforms.uA = { value: GROUND_A };
    shader.uniforms.uB = { value: GROUND_B };
    shader.uniforms.uOut = { value: GROUND_OUT };
    shader.uniforms.uBounds = { value: new THREE.Vector4(bounds.minX, bounds.minZ, bounds.maxX, bounds.maxZ) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWorld;
        uniform vec3 uA; uniform vec3 uB; uniform vec3 uOut; uniform vec4 uBounds;
        float gridLine(vec2 p, float size) {
          vec2 g = abs(fract(p / size - 0.5) - 0.5) / fwidth(p / size);
          return 1.0 - min(min(g.x, g.y), 1.0);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 p = vWorld.xz;
        float blotch = 0.5 + 0.25 * sin(p.x * 0.013 + 1.3) * sin(p.y * 0.017) + 0.25 * sin((p.x + p.y) * 0.004);
        vec3 g = mix(uA, uB, blotch);
        float d = length(vWorld - cameraPosition);
        float fine = gridLine(p, 10.0) * smoothstep(260.0, 40.0, d);
        float coarse = gridLine(p, 100.0) * smoothstep(1500.0, 200.0, d);
        g = mix(g, g * 0.86, max(fine * 0.55, coarse * 0.8));
        vec2 o = max(uBounds.xy - p, p - uBounds.zw);
        float outside = smoothstep(0.0, 60.0, max(o.x, o.y));
        g = mix(g, uOut, outside * 0.8);
        diffuseColor.rgb = g;`);
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.renderOrder = ORDER.ground;
  ground.receiveShadow = true;
  ground.frustumCulled = false;
  scene.add(ground);

  return {
    sun,
    follow(target) {
      sky.position.set(target.x, 0, target.z);
      sun.target.position.copy(target);
      sun.position.copy(target).addScaledVector(sunDir, 60);
    },
  };
}
