# Decisions log

Newest at the bottom. One line of what, one of why.

## Milestone 1

- **Game lives in `bathery-run/` inside the portfolio repo, fully
  self-contained.** The session was opened on the portfolio repo; the game has
  its own package.json so it can be moved to its own repo with `git mv` /
  `git subtree split` at any time. The Next.js app only gains an `exclude`.
- **Own tyre model on Rapier rays, not Rapier's `DynamicRayCastVehicleController`.**
  The built-in controller has a simple friction clamp with no falling slip
  curve, so slides either don't start or don't stop. Handling decides the
  project, so we own it.
- **Physics at fixed 120 Hz, rendering interpolated.** Stiff suspension springs
  and tyre forces are stable at 120 Hz without implicit tricks; one rigid body
  costs almost nothing.
- **`@dimforge/rapier3d-compat` (wasm inlined as base64).** One file, no wasm
  loader config, works in Node for tests. Costs ~4.3 MB raw / ~1.3 MB gzip of
  the 10 MB budget. Revisit (non-compat build + streaming compile) in the M3
  performance pass if first load is tight.
- **Local coordinates: x = east, z = south (so north is -Z), y = up, metres,
  origin 11.6629 N 76.2647 E.** Matches Three.js right-handed convention with
  a map-like top view.
- **Roads in one file this milestone, meshed in 500 m chunks.** The whole
  network is a few hundred KB; real tile streaming arrives with buildings in
  M3 where it pays for itself. Chunked meshes already give frustum culling.
- **Road width from highway class, not tags.** Almost no `width`/`lanes` tags
  in the area.
- **Speed cues (dashes, posts, ground grid, skid marks, dust, engine synth)
  included in M1 even though the brief says "flat untextured ground".** No
  textures are used, but with nothing moving past the camera speed is
  unreadable and handling can't be judged. Engine audio is a small synth, to be
  replaced in M5.
- **Jeep is a generic open-top hill jeep built from primitives.** No real
  brand shapes or badges.
- **Roads fetched from Overture Maps (release 2026-12-16.0), not Overpass, for
  the committed data.** The build container could not complete a connection to
  overpass-api.de even once allowed. Overture's transportation theme is the
  OpenStreetMap road network republished under ODbL, and the brief already
  names Overture as a source. `fetch-osm.ts` (Overpass) remains the primary
  script and writes the same raw format. Counts differ from the brief's 642
  ways because Overture splits ways differently: 1173 segments in the bbox,
  1155 drivable, 41 named, 145.5 km. Its class `unknown` (131 segments, OSM
  `highway=road`) is kept as a narrow minor road.
- **Flat-world draw order instead of depth for ground, roads, paint and skid
  marks.** They are coplanar, so they are painted back to front with depth
  test off (ground, roads by rank, paint, skids). No z-fighting at any
  distance, no polygon offset. This only works while the world is flat and
  must be replaced when terrain arrives in M2.
- **Slides are an assisted model, not pure tyre physics.** Normal cornering is
  rear-biased grip (mild understeer, no surprise spins on a keyboard). Past
  10 deg of body slip three helpers fade in: front wheels self-align with the
  direction of travel, the driver's steering becomes "how much angle", and
  throttle keeps the rear loose. Measured result: handbrake gives ~48 deg of
  slip, steer + throttle holds 30-38 deg, letting go recovers in about 1 s.
  All of it is in `config.ts` and the `?tune` panel.
- **Tyre forces are applied as continuous forces, not impulses.** Impulses
  applied before `world.step()` are integrated differently from gravity by
  Rapier's substepping solver and left a constant 3 cm/s phantom velocity.
- **Jeep static parts merged per material.** 176 draw calls down to ~46 with
  shadows; matters for the phone target.
- **Dynamic resolution.** Pixel ratio steps down when frames exceed 21 ms and
  back up when under 12 ms, so weak GPUs trade sharpness for frame rate.
- **Moved to its own repository (JAYESH4122/bathery-run).** The game started in
  `bathery-run/` inside the portfolio repo; its history was carried over with
  `git subtree split`, and the game now sits at the repo root.
