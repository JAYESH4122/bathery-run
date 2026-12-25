# Milestone 3 plan: the town

Goal: the empty land becomes Sulthan Bathery. Every mapped footprint gets a
building in a Kerala small-town style, the main roads get poles, wires, bus
shelters and shop signboards, and it all still runs at the target frame rate.

## What the data gives us

- Overture buildings in the bbox: 13,487 footprints (373 OpenStreetMap, 13,114
  Google Open Buildings). 17 have floor counts, 3 have heights. Almost none
  have a type.
- 33 mapped bus stops and 3 bus stations (OpenStreetMap).
- No real business names are read from the data at all. Shop names are invented.

## Approach

**Pipeline**: `fetch-overture-buildings.py` -> `data/raw/buildings.json`;
`build-buildings.ts` projects, simplifies, drops slivers, pulls footprints
back from carriageways (or drops them), and writes one compact binary
`public/world/buildings.bin` plus `town.json` (bus stops).

**Generator** (runtime, seeded by building id, so the town is the same every
time):
- Type from the data when present, otherwise from context: footprints facing a
  bigger road are shops, the rest houses. 1 to 3 floors.
- Geometry stays tiny: one quad per wall and floor band, a roof, a parapet, a
  sunshade slab and a signboard. Windows, doors, shutters, paint weathering
  and roof tiles are drawn by the wall shader from wall-space coordinates, so
  detail costs no triangles and stays crisp up close.
- Flat concrete roofs with parapets and water tanks; some houses get a hipped
  terracotta roof.
- Signboards use a canvas-drawn atlas of invented Malayalam / English names.
- Places of worship, schools and hospitals get a plain, dignified treatment
  (no shutters, no signboards) until the hand-built landmarks of M6.

**Streaming**: buildings join the existing 128 m terrain tiles: one merged
mesh per tile, built on demand; convex colliders only around the jeep. Trees
no longer grow inside footprints.

**Street furniture**: concrete electric poles with sagging wires along
roads, bus shelters at the mapped stops. Poles and shelters are solid.

**Performance pass**: measure draw calls and triangles per view, cut the
biggest costs (road ribbon density, marker posts, tree count in town),
check build size and tile build time.

## Risks
1. *Footprints from satellite detection are rough* (overlaps, slivers, on
   roads). Clean in the pipeline; test that none touches a carriageway.
2. *Buildings on slopes.* Floor at the highest corner, walls continue down
   as a plinth. No terrain flattening under 13 k buildings.
3. *Procedural facades look repetitive or noisy.* Judge from screenshots at
   street level and from above; vary by seed, keep palette controlled.
4. *Malayalam text rendering* depends on device fonts. English line always
   present as fallback.
5. *Frame time.* Budget: buildings about 40 triangles each, one draw call per
   tile. Tile build must stay within a few ms.

## Verification
- `npm test`: no footprint within the road clearance; generator is
  deterministic; the jeep cannot drive through a building; earlier tests pass.
- Headless screenshots: main street, side street, hilltop view, junction from
  above, `?low`. Draw calls, triangles, tile build time, build size.
- Real frame rate: owner check with `F3`.

## Outcome

Built as planned. 12,780 buildings, 3,154 poles, 30 bus shelters; the whole
town is 315,000 triangles. 26 tests pass. Not done: buildings beyond the near
ring, camera-tested frame rate on real hardware (no GPU in the build
container). Details in `docs/decisions.md`.
