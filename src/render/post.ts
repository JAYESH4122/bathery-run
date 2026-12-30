import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * The film look: the scene is drawn in HDR, bright things bloom, and the final
 * picture gets a gentle contrast curve, a little extra colour and a vignette.
 * Full detail preset only; phones draw straight to the screen.
 */
export class Post {
  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly grade: ShaderPass;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.2, 0.4, 1.7);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uNight: { value: 0 } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse; uniform float uTime; uniform float uNight; varying vec2 vUv;
        void main() {
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          // A soft S-curve: deeper shadows, cleaner highlights.
          c = mix(c, c * c * (3.0 - 2.0 * c), 0.3 * (1.0 - 0.8 * uNight));
          // A little more colour, with shadows leaning cool and highlights warm.
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c = mix(vec3(l), c, 1.14);
          c *= mix(vec3(0.97, 0.99, 1.04), vec3(1.03, 1.0, 0.96), smoothstep(0.15, 0.8, l));
          // Vignette.
          vec2 q = vUv - 0.5;
          c *= 1.0 - dot(q, q) * 0.45;
          // Fine grain hides banding in skies and fog.
          float g = fract(sin(dot(gl_FragCoord.xy + uTime * 60.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
          c += g * 0.012;
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.composer.addPass(this.grade);
  }

  setSize(width: number, height: number, pixelRatio: number) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  /** `night` 0..1 and `wet` 0..1 from the atmosphere: lamps and wet roads glow more after dark. */
  render(time: number, night: number, wet: number) {
    // By day only true highlights bloom (sun glints, lamps); the sky itself must not.
    this.bloom.threshold = 1.7 - 1.05 * night;
    this.bloom.strength = 0.16 + 0.34 * night + 0.08 * wet;
    this.grade.uniforms.uTime.value = time % 10;
    this.grade.uniforms.uNight.value = night;
    this.composer.render();
  }
}
