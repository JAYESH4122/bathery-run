import * as THREE from 'three';

/** A flat stand-in until the real picture arrives (and in tests, where none ever does). */
function flat(r: number, g: number, b: number): THREE.Texture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
  t.needsUpdate = true;
  return t;
}

const NAMES = ['grass', 'turf', 'laterite', 'asphalt'] as const;
type Name = (typeof NAMES)[number];

/**
 * Photographed ground surfaces (Poly Haven, CC0), shared by the land and the
 * roads. Each is used as fine detail over the map's own colours, so the
 * place keeps its palette but gains real grass, soil and tarmac up close.
 * `mean` is each picture's average colour, for dividing it out.
 */
export const groundTex = {
  uniforms: {
    uGrass: { value: flat(150, 130, 90) },
    uTurf: { value: flat(80, 62, 26) },
    uLaterite: { value: flat(102, 64, 48) },
    uAsphalt: { value: flat(94, 93, 88) },
    uGrassN: { value: flat(128, 128, 255) },
    uLateriteN: { value: flat(128, 128, 255) },
    uAsphaltN: { value: flat(128, 128, 255) },
  } as Record<string, { value: THREE.Texture }>,
  mean: {
    grass: 'vec3(0.3198, 0.2357, 0.1061)',
    turf: 'vec3(0.0816, 0.0491, 0.0087)',
    laterite: 'vec3(0.132, 0.0499, 0.0283)',
    asphalt: 'vec3(0.112, 0.1104, 0.0982)',
  } satisfies Record<Name, string>,
};

/** Fetch the pictures. Until this resolves the ground is drawn with flat stand-ins. */
export async function loadGroundTextures(anisotropy: number): Promise<void> {
  const loader = new THREE.TextureLoader();
  const load = async (file: string, colour: boolean) => {
    const t = await loader.loadAsync(`textures/${file}.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = anisotropy;
    return t;
  };
  const u = groundTex.uniforms;
  const jobs: Promise<void>[] = [];
  const set = (key: string, file: string, colour: boolean) => jobs.push(load(file, colour).then((t) => void (u[key].value = t)));
  set('uGrass', 'grass', true);
  set('uTurf', 'turf', true);
  set('uLaterite', 'laterite', true);
  set('uAsphalt', 'asphalt', true);
  set('uGrassN', 'grass_n', false);
  set('uLateriteN', 'laterite_n', false);
  set('uAsphaltN', 'asphalt_n', false);
  await Promise.all(jobs);
}
