import { atmo } from '../atmosphere/atmosphere';
import * as THREE from 'three';
import fontUrl from '@fontsource/noto-sans-malayalam/files/noto-sans-malayalam-malayalam-700-normal.woff2?url';
import { SIGN_COLS, SIGN_ROWS, signList } from './signNames';
import { STOREY } from './town';

// Board colour, text colour, accent.
const BOARDS = [
  ['#c8201c', '#ffffff', '#ffd94a'], ['#ffd21f', '#14213d', '#c8201c'], ['#0c4da2', '#ffffff', '#ffd94a'], ['#f4f1e6', '#b3141a', '#0c4da2'],
  ['#12733b', '#ffffff', '#ffe27a'], ['#1b1b1d', '#ffcf33', '#ffffff'], ['#e8611a', '#ffffff', '#1b1b1d'], ['#f7f3ea', '#12733b', '#c8201c'],
  ['#f2c21a', '#1b1b1d', '#1b1b1d'],
];

/** Paints every signboard into one texture. Malayalam on top, English below. */
export async function buildSignAtlas(size = 1024): Promise<THREE.CanvasTexture> {
  const FONT = 'Bathery Malayalam';
  try {
    const face = new FontFace(FONT, `url(${fontUrl})`, { weight: '700' });
    document.fonts.add(await face.load());
  } catch {
    // No font: the English line still reads.
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const cw = size / SIGN_COLS, ch = size / SIGN_ROWS;
  const fit = (text: string, font: (px: number) => string, px: number, max: number) => {
    g.font = font(px);
    const w = g.measureText(text).width;
    if (w > max) g.font = font((px * max) / w);
  };
  signList().forEach((s, i) => {
    const x = (i % SIGN_COLS) * cw, y = Math.floor(i / SIGN_COLS) * ch;
    const [bg, fg, accent] = BOARDS[s.style % BOARDS.length];
    g.fillStyle = bg;
    g.fillRect(x, y, cw, ch);
    g.strokeStyle = accent;
    g.lineWidth = ch * 0.05;
    g.strokeRect(x + ch * 0.06, y + ch * 0.06, cw - ch * 0.12, ch - ch * 0.12);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = fg;
    fit(s.ml, (px) => `700 ${px}px "${FONT}", "Noto Sans Malayalam", "Nirmala UI", sans-serif`, ch * 0.44, cw * 0.86);
    g.fillText(s.ml, x + cw / 2, y + ch * 0.37);
    g.fillStyle = s.style % 3 === 0 ? accent : fg;
    fit(s.en, (px) => `800 ${px}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`, ch * 0.25, cw * 0.84);
    g.fillText(s.en, x + cw / 2, y + ch * 0.75);
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * One material for the whole town. Geometry is a few flat quads per building;
 * windows, doors, shutters, roof tiles and monsoon stains are drawn here from
 * each wall's own coordinates (aWall = u along the wall, v above the floor,
 * wall length, height of the storeys), so detail costs no triangles.
 */
export function townMaterial(signs: THREE.Texture | null): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSigns = { value: signs };
    shader.uniforms.uLamp = atmo.uLamp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aWall;\nattribute vec2 aStyle;\nvarying vec4 vWall;\nvarying vec2 vStyle;\nvarying vec3 vTownPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = aWall;\nvStyle = aStyle;\nvTownPos = (modelMatrix * vec4(position, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec4 vWall;
        varying vec2 vStyle;
        varying vec3 vTownPos;
        uniform sampler2D uSigns;
        uniform float uLamp;
        vec3 tGlow;
        const float STOREY = ${STOREY.toFixed(2)};
        float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(tHash(i), tHash(i + vec2(1, 0)), f.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), f.x), f.y);
        }
        // 1 inside a box centred on c with half-size h, with a soft edge of width aa.
        float tBox(vec2 p, vec2 c, vec2 h, float aa) {
          vec2 d = abs(p - c) - h;
          return 1.0 - smoothstep(-aa, aa, max(d.x, d.y));
        }
        vec3 tHue(float h) { return 0.55 + 0.45 * cos(6.2831 * (h + vec3(0.0, 0.33, 0.67))); }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          // Snap the seed: interpolation jitter would otherwise speckle every hash that uses it.
          float style = floor(vStyle.x + 0.5), seed = floor(vStyle.y * 512.0 + 0.5) / 512.0;
          float dist = length(vTownPos - cameraPosition);
          float aa = clamp(dist * 0.0014, 0.004, 0.4);
          float detail = smoothstep(520.0, 220.0, dist);
          vec3 paint = diffuseColor.rgb;
          vec3 col = paint;
          tGlow = vec3(0.0);
          if (style < 4.5) {
            float u = vWall.x, v = vWall.y, len = vWall.z, top = vWall.w;
            vec3 glass = mix(vec3(0.05, 0.065, 0.08), vec3(0.2, 0.27, 0.33), smoothstep(0.0, STOREY, mod(v, STOREY)) * 0.5);
            if (v < 0.0) {
              // Plinth and whatever wall runs down a slope: bare, damp cement.
              col = mix(paint * 0.55, vec3(0.3, 0.27, 0.24), 0.5);
            } else if (v < top) {
              float fl = floor(v / STOREY), fv = v - fl * STOREY;
              bool shop = style > 0.5 && style < 1.5 && fl < 0.5;
              float bays = max(1.0, floor(len / (shop ? 4.4 : style > 2.5 && style < 3.5 ? 2.6 : 3.1)));
              float bw = len / bays, bi = min(floor(u / bw), bays - 1.0), bu = u - (bi + 0.5) * bw;
              float h1 = tHash(vec2(bi + seed * 91.0, fl * 7.0 + seed * 13.0));
              if (shop) {
                // A rolling shutter per shop: some down, most up showing a dim, stocked interior.
                float open = tBox(vec2(bu, fv), vec2(0.0, 1.22), vec2(bw * 0.5 - 0.2, 1.3), aa);
                vec3 inside;
                if (h1 < 0.28) {
                  vec3 tint = mix(vec3(0.5, 0.53, 0.56), tHue(h1 * 9.0) * 0.5, step(0.14, h1) * 0.6);
                  inside = tint * (0.8 + 0.2 * mix(0.5, sin(fv * 52.0), detail));
                } else {
                  vec2 g = vec2(bu * 4.6 + h1 * 7.0, fv * 3.4);
                  float item = tHash(floor(g) + seed * 31.0);
                  vec2 gf = fract(g);
                  float shelf = step(0.12, gf.y) * step(0.1, gf.x) * step(0.35, item);
                  inside = mix(vec3(0.045, 0.04, 0.035), mix(vec3(0.2, 0.17, 0.13), tHue(item * 5.0) * 0.32, 0.45), shelf * detail * smoothstep(2.5, 0.4, fv));
                  // Daylight reaches the floor just inside.
                  inside += vec3(0.07, 0.06, 0.05) * smoothstep(0.9, 0.0, fv);
                }
                col = mix(col, inside, open);
                // After dark an open shop is the brightest thing on the street: tube light on stock.
                if (h1 >= 0.28 && tHash(vec2(bi + seed * 5.0, 2.0)) > 0.22) tGlow = (inside * 2.0 + vec3(0.1, 0.1, 0.085)) * vec3(1.0, 0.97, 0.88) * open * uLamp;
                // Painted pillars between shops.
                col = mix(col, paint * 0.82, (1.0 - open) * step(fv, 2.55) * 0.5);
              } else {
                bool blank = style > 1.5 && style < 2.5;
                bool hall = style > 2.5 && style < 3.5;
                float has = step(blank ? 0.62 : hall ? 0.0 : 0.14, h1) * step(1.7, bw);
                bool door = style > 3.5 && fl < 0.5 && abs(bi - floor(bays * 0.5)) < 0.5;
                vec2 wc = vec2(0.0, hall ? 1.6 : 1.55), wh = vec2(min(hall ? 0.5 : 0.62, bw * 0.3), hall ? 0.8 : 0.6);
                if (door) { wc = vec2(0.0, 1.05); wh = vec2(0.52, 1.05); has = 1.0; }
                float frame = tBox(vec2(bu, fv), wc, wh + 0.08, aa) * has;
                float pane = tBox(vec2(bu, fv), wc, wh, aa) * has;
                vec3 woodwork = mix(vec3(0.33, 0.2, 0.11), vec3(0.85, 0.84, 0.8), step(0.5, tHash(vec2(seed * 57.0, 3.0))));
                vec3 fill = door ? vec3(0.3, 0.17, 0.09) * (0.85 + 0.15 * step(0.5, fract(bu * 2.2 + 0.5)))
                  : glass * (0.75 + 0.5 * step(0.08, abs(fract(bu / (wh.x * 2.0) * 3.0 + 0.5) - 0.5)) * step(0.5, detail) + 0.25 * (1.0 - step(0.5, detail)));
                // Lit from within, now and then: a curtain.
                if (!door && h1 > 0.8) fill = mix(fill, tHue(h1 * 3.0) * 0.25, 0.6);
                col = mix(col, woodwork, frame);
                col = mix(col, fill, pane);
                // Some rooms have a light on: warm bulbs mostly, the odd cold tube.
                float room = tHash(vec2(bi * 3.0 + seed * 71.0, fl * 5.0 + seed * 29.0));
                if (!door && room > (hall ? 0.75 : 0.58)) {
                  vec3 bulb = room > 0.9 ? vec3(0.75, 0.9, 1.0) : mix(vec3(1.0, 0.62, 0.25), vec3(1.0, 0.8, 0.5), fract(room * 17.0));
                  float bars = 0.75 + 0.25 * step(0.08, abs(fract(bu / (wh.x * 2.0) * 3.0 + 0.5) - 0.5));
                  tGlow = bulb * pane * bars * (0.55 + 0.45 * fract(room * 31.0)) * uLamp * mix(0.8, 1.0, detail);
                }
                // Sunshade slab above each opening, and its shadow.
                float shade = tBox(vec2(bu, fv), vec2(0.0, wc.y + wh.y + 0.2), vec2(wh.x + 0.3, 0.07), aa) * has;
                col = mix(col, paint * 0.6, shade);
                col *= 1.0 - 0.22 * tBox(vec2(bu, fv), vec2(0.0, wc.y + wh.y - 0.12), vec2(wh.x + 0.3, 0.2), 0.12) * has * (1.0 - shade);
              }
              // Floor slab edge.
              col = mix(col, paint * 1.06, step(0.5, fl) * (1.0 - smoothstep(0.1, 0.1 + aa, fv)) * 0.6);
            } else {
              // Parapet with a coping line.
              col = paint * (0.93 + 0.1 * smoothstep(0.12, 0.12 + aa, v - top));
            }
            // Monsoon: black streaks run down from the top, red earth splashes up from the ground.
            float streak = tNoise(vec2(u * 1.9 + seed * 50.0, v * 0.16)) * tNoise(vec2(u * 0.4 + seed * 9.0, 1.7));
            float damp = smoothstep(top - 2.2, top + 0.6, v);
            col *= 1.0 - 0.55 * streak * damp * mix(0.6, 1.0, detail);
            float splash = smoothstep(1.1, 0.0, v) * tNoise(vec2(u * 2.3 + seed * 20.0, v * 3.0));
            col = mix(col, vec3(0.36, 0.2, 0.12), splash * 0.4 * step(0.0, v));
            col *= 0.94 + 0.12 * tNoise(vec2(u * 0.35 + seed * 77.0, v * 0.35));
            col = mix(paint * 0.9, col, mix(0.55, 1.0, detail));
          } else if (style < 5.5) {
            // Flat concrete roof: weathered, patchy.
            float n = tNoise(vWall.xy * 0.45 + seed * 40.0) * 0.6 + tNoise(vWall.xy * 2.1) * 0.4;
            col = paint * (0.72 + 0.4 * n);
            col = mix(col, vec3(0.16, 0.18, 0.14), smoothstep(0.62, 0.9, tNoise(vWall.xy * 0.23 + seed * 11.0)) * 0.5);
          } else if (style < 6.5) {
            // Mangalore tiles: rows up the slope, staggered columns, mossy in patches.
            float row = vWall.y * 3.2, rf = fract(row);
            float tile = fract(vWall.x * 4.2 + floor(row) * 0.5);
            float shadeT = (0.78 + 0.22 * rf) * (0.9 + 0.1 * smoothstep(0.0, 0.25, tile) * smoothstep(1.0, 0.75, tile));
            col = paint * mix(0.9, shadeT, detail) * (0.85 + 0.3 * tNoise(vWall.xy * 0.8 + seed * 30.0));
            col = mix(col, vec3(0.12, 0.14, 0.09), smoothstep(0.55, 0.85, tNoise(vWall.xy * 0.37 + seed * 17.0)) * 0.45);
          } else if (style < 7.5) {
            col = texture2D(uSigns, vWall.xy).rgb;
            col *= 0.92 + 0.08 * tNoise(vWall.xy * 90.0);
            // Most shop boards are lit from the front at night.
            if (tHash(vec2(seed * 43.0, 9.0)) > 0.3) tGlow = col * 0.75 * uLamp;
          }
          diffuseColor.rgb = col;
        }`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += tGlow;');
  };
  return mat;
}

export function wireMaterial(): THREE.LineBasicMaterial {
  return new THREE.LineBasicMaterial({ color: 0x15171a, transparent: true, opacity: 0.85 });
}
