import * as THREE from 'three';

/**
 * Rain as streaks in a box that travels with the camera. Every drop's position
 * is worked out in the vertex shader from the clock, so the CPU does nothing
 * per drop and the rain never runs out however far you drive.
 */
export class Rain {
  readonly mesh: THREE.Mesh;
  private readonly uniforms = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    /** Fall velocity relative to the camera, m/s: slants with the wind and with your own speed. */
    uFall: { value: new THREE.Vector3(0, -17, 0) },
    uLight: { value: new THREE.Color(1, 1, 1) },
    uAmount: { value: 0 },
  };
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly wind = new THREE.Vector3();

  constructor(private readonly max: number) {
    const g = (this.geometry = new THREE.InstancedBufferGeometry());
    // One thin quad: x across (-1..1), y along the streak (0..1).
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(max * 4);
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        vertexShader: /* glsl */ `
          attribute vec4 aSeed;
          uniform float uTime; uniform vec3 uCam; uniform vec3 uFall;
          varying float vAlpha; varying float vAlong;
          const vec3 BOX = vec3(44.0, 28.0, 44.0);
          void main() {
            // Each drop falls along uFall and wraps inside the box around the camera.
            vec3 p = aSeed.xyz * BOX + uFall * uTime * (0.85 + 0.3 * aSeed.w);
            p = mod(p - uCam + BOX * 0.5, BOX) - BOX * 0.5 + uCam;
            vec3 dir = normalize(uFall);
            float len = 0.55 + 0.5 * aSeed.w;
            vec3 toCam = normalize(cameraPosition - p);
            vec3 side = normalize(cross(dir, toCam));
            vec3 w = p - dir * len * position.y + side * position.x * 0.011;
            vec4 mv = viewMatrix * vec4(w, 1.0);
            float d = -mv.z;
            // Fade in close to the lens and out at the edge of the box.
            vAlpha = smoothstep(0.6, 3.0, d) * (1.0 - smoothstep(14.0, 22.0, d));
            vAlong = position.y;
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform vec3 uLight; uniform float uAmount;
          varying float vAlpha; varying float vAlong;
          void main() {
            float a = vAlpha * sin(vAlong * 3.14159) * 0.5 * uAmount;
            if (a < 0.004) discard;
            gl_FragColor = vec4(uLight, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    this.mesh.visible = false;
  }

  /**
   * `amount` 0..1. `light` is the colour drops catch (sky by day, lamps by night).
   * (vx, vz) is the camera's own velocity, which is what makes rain streak past when you drive.
   */
  update(time: number, camera: THREE.Vector3, amount: number, light: THREE.Color, vx: number, vz: number) {
    this.mesh.visible = amount > 0.02;
    if (!this.mesh.visible) return;
    const u = this.uniforms;
    u.uTime.value = time;
    u.uCam.value.copy(camera);
    // A gusting wind from the south-west, as the monsoon comes.
    this.wind.set(2.5 + Math.sin(time * 0.31) * 1.5, 0, -1.5 + Math.sin(time * 0.23 + 1) * 1.2);
    u.uFall.value.set(this.wind.x - vx * 0.55, -17, this.wind.z - vz * 0.55);
    u.uLight.value.copy(light);
    u.uAmount.value = Math.min(1, 0.45 + amount * 0.7);
    this.geometry.instanceCount = Math.floor(this.max * Math.min(1, amount * 1.15));
  }
}
