# Milestone 2 plan: the land

Goal: the jeep drives over the real shape of Sulthan Bathery. Hills, valleys,
streams and ponds, forest and paddy, a sky worth looking at. Still no
buildings. The question this milestone answers: "does the place feel like
Wayanad when you crest a hill?", without losing the M1 handling.

## What the data gives us (checked before planning)

| Source | In the bbox | Licence |
| --- | --- | --- |
| Copernicus GLO-30 DEM, tile N11 E076 | 144 x 180 samples, 786 m to 930 m | free, attribution required |
| Overture base/water (OpenStreetMap) | 129 features: 102 streams, 11 river parts, 16 ponds and other areas | ODbL |
| Overture base/land_use + land (OpenStreetMap) | 112 polygons, mostly residential, farmland, schools | ODbL |
| Overture base/land_cover (ESA WorldCover 10 m) | 47 polygons: shrub, crop, urban, forest, barren | CC BY 4.0 |
| Overture buildings (for M3, counted now) | 13,549 footprints: 376 OSM, 13,173 Google Open Buildings | ODbL / CC BY 4.0 |

OSM land use covers only part of the area, so ESA WorldCover (through
Overture) fills the gaps. It is a new source with a clear licence.

## Approach

**Pipeline (offline)**
- `fetch-terrain.py`: crop the GLO-30 tile to the bbox plus a 2 km margin
  (the margin becomes the hills on the horizon) into `data/raw/dem.*`.
- `fetch-overture-land.py`: water, land use, land cover into `data/raw/land.json`.
- `build-terrain.ts`: resample to a 30 m local grid, smooth (GLO-30 is a
  surface model, tree canopy shows up as lumps), write `public/world/terrain.bin`.
- `build-roads.ts` (extended): give every road vertex a height. Heights start
  from the terrain, then are relaxed along the road graph so gradients are
  smooth and crossings agree. Roads stored with a point at least every 12 m.
- `build-land.ts`: rasterise land use and land cover into a 16 m zone grid
  (`zones.bin`), and write waterways and ponds with bed heights (`water.json`).

**One height function at runtime**
`heightAt(x, z)` = smooth terrain, cut down along streams, then benched flat
across every road with a blended embankment. Terrain mesh, road ribbons,
physics and tree placement all sample this one function, so nothing can
disagree about where the ground is.

**Terrain rendering**
- Near ring: 128 m tiles at 4 m cells, built on demand around the player
  (a couple per frame), each with a skirt. This is the first tile streaming.
- Far: the whole area plus the margin at 32 m, in 1 km blocks. A block hides
  the squares that a near tile covers.
- Roads are only drawn in the near ring and dissolve before its edge, because
  a coarse far mesh cannot hold a 5 m bench without the hill poking through.
- Colour from the zone grid, slope and noise, in the vertex colours. No textures.

**Physics**
- A Rapier heightfield per near tile, only for the tiles around the jeep.
- Tyre forces move from "flat world" to the contact plane, using the ray's
  hit normal. Flat-ground behaviour must be unchanged (existing tests).
- A hill-hold so the jeep does not roll away when parked on a slope.

**Roads**: draped ribbons subdivided to 4 m, edge skirts, rounded corner
fillets where roads meet, centre lines that carry through side-road junctions
on the main road.

**Water**: stream ribbons and pond surfaces with a simple animated shader;
shallow fords slow the jeep and splash.

**Vegetation**: per-tile merged tree meshes (broadleaf, areca/coconut palm,
shrub), density by zone, seeded by tile so the land is the same every visit.
Trunks of big trees are solid near the jeep.

**Sky**: gradient dome with a sun disc and drifting procedural clouds; fog
colour matched to the horizon.

## Risks
1. *Handling regresses on slopes* (sliding downhill at rest, odd grip on
   cambers). Flat tests stay as they are; new tests for hill start, parked
   hold, and a descent.
2. *Road and terrain fight* (z-fighting, grass through asphalt). The terrain
   under a road sits a little lower than the ribbon and the wheel rays add
   that step back. Verify with screenshots on the steepest roads.
3. *GLO-30 is a surface model at 30 m.* Roads on real cuttings and
   embankments get approximated. Graph relaxation keeps gradients drivable.
4. *Rapier heightfield orientation and seams.* Unit test: ray hits must match
   `heightAt` within a few cm, including across tile edges.
5. *Frame time on phones.* Triangle budget: near ring about 150 k, far about
   60 k in view, trees about 100 k. Tile builds capped per frame.
6. *First-load size.* Target under 600 KB of world data in total.
   (Outcome: 700 KB raw; the whole build is 5.5 MB against the 10 MB limit.)

## Verification
- `npm test`: M1 handling bands unchanged on flat ground, plus slope tests and
  the heightfield-matches-heightAt test.
- Headless Chromium: scripted drives over the steepest named road, a stream
  crossing and a forest edge; screenshots; no console errors; physics ms,
  tile build ms (worst frame), draw calls, triangles, bundle and data size.
- Real GPU frame rate still has to be checked by the owner with `F3`.
