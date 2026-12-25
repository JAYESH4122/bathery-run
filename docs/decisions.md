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
