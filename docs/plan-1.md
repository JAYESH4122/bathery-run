# Milestone 1 plan: drive test

Goal: one jeep on the real Sulthan Bathery road network, flat ground, no
buildings. The only question this milestone answers is "is driving this jeep
fun for five minutes with nothing else to do?".

## Approach

**Data pipeline (offline, `scripts/`)**
- `fetch-osm.ts` asks Overpass for every `highway=*` way in the bbox
  `76.235,11.645,76.285,11.685` and stores the raw reply in `data/raw/`.
- `build-roads.ts` projects to local metres (equirectangular around
  11.6629 N, 76.2647 E; error under 1 cm per km at this size), drops
  footpaths/steps, splits ways at shared nodes into a junction graph,
  simplifies, quantises to decimetres and writes `public/world/roads.json`.
- The game only ever reads `public/world/*`. No map API at runtime.

**Vehicle (the part that matters)**
- Rapier rigid body for the chassis; wheels are four suspension rays, not
  bodies. Tyre forces are our own model rather than Rapier's built-in vehicle
  controller, because drift feel lives in the tyre curve and we need to own it.
- Tyre: slip-angle curve that peaks then falls off (so a slide is sustainable),
  friction circle shared between drive/brake and cornering (so throttle and
  handbrake change the balance), load sensitivity, separate road / off-road
  surfaces.
- Rear-wheel drive, 4-speed auto, torque curve, engine braking.
- Fixed 120 Hz physics, render interpolated.
- All tuning numbers in one `config.ts`; `?tune` opens a live slider panel.

**Camera**
- Spring chase camera that follows velocity direction more than body
  direction, so a slide shows the side of the jeep. FOV and distance open up
  with speed; small shake from speed and surface.

**Speed cues on a flat untextured world**
- Lane dashes and edge lines on roads, roadside marker posts, a procedural
  (shader, not texture) ground grid, skid marks, dust, a synthesised engine
  note. Without these a flat world gives no sense of speed and the handling
  can't be judged.

**Input**: keyboard, gamepad, touch from day one, behind one `InputState`.

## Risks
1. *Handling never feels right.* Mitigation: numeric handling tests (0-60,
   braking distance, skid-pad g, handbrake-turn yaw, rollover) so tuning is
   measured, plus the live panel for the owner to tune by hand.
2. *Raycast vehicle instability* (jitter at rest, tipping). Mitigation: 120 Hz,
   force clamped to "what would stop the slip this step", lowered centre of
   mass, anti-roll bar.
3. *OSM road data quality* (missing widths, dead ends, layered bridges).
   Widths come from highway class; everything is flat this milestone.
4. *Overpass not reachable from the build container.* Ask the owner to allow
   the host; the script also runs fine on any normal machine.
5. *Phone performance.* One draw call per road chunk, instanced posts, shadow
   only for the jeep, pixel-ratio cap.

## Verification
- `npm test`: handling numbers within target bands; jeep rests still; no
  rollover in a hard slalom.
- Headless Chromium: scripted drive, screenshots at rest / speed / mid-drift,
  no console errors, physics ms per frame, draw calls, triangles, bundle size.
- Real GPU frame rate cannot be measured in the container; the in-game
  frame-time overlay (`F3`) is there for the owner to check on real devices.
