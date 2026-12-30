# Plan 8: the look

The game plays, but it looks like programmer art: a jeep made of boxes, flat
ground, dark blob trees, block people, flat light. The aim now is the look of
a small, well-loved indie game: a clear style held everywhere, not realism.

## Direction

Stylised and warm, not photoreal. Photoreal needs scanned assets and a GPU
budget this game does not have (60 fps on a mid-range laptop, under 10 MB).
A clean low-poly style with good light, colour and ground detail is what
small award-winning driving games do, and it can all be made in code, so the
"fictional, no outside assets without permission" rules still hold.

Rules of the style:

- Soft shapes: bevelled edges, curved panels, no bare boxes near the camera.
- Light does the work: warm sun, cool shadows, haze with distance.
- The ground is never one flat colour: grass you can see, worn verges.
- A small, chosen palette: laterite red, paddy green, monsoon sky, lime-wash
  walls, the jeep's green.

## Slices, most visible first

1. **The jeep.** Rebuilt: shaped body and wings, slotted grille, round lamps
   with bezels, real wheels with rims and tread, sagging canvas top, mirrors,
   number plate, a driver at the wheel.
2. **Ground and light.** Grass tufts near the camera that sway, softer
   verges, warmer sun and cooler fill, a gentler grade.
3. **Trees and plants.** Lighter, rounder crowns; banana, areca and coconut
   that read as themselves.
4. **Town.** Roof overhangs, verandas, shutters, awnings, clutter.
5. **People and traffic.** Rounded figures; buses and autos to match the jeep.
6. **Water and paddy.** Reflections and edges.

Each slice is shown before and after, and measured (draw calls, triangles,
frame time) before the next begins.

## Budget

No more than about 60 extra draw calls and 250 k triangles in all on the
full preset; the lighter preset keeps the new jeep and loses the grass
density first.

## Risks

- Frame rate on a real GPU is still unmeasured here; every slice reports its
  cost so it can be judged on your machine.
- Procedural art has a ceiling. If, after these slices, it is still short of
  the bar, the honest next step is hand-made or CC0 models, which needs your
  yes.

## Outcome so far: slices 1 and 2, and people brought forward

- **Jeep rebuilt.** Shaped tub sides with the cut-down door and wheel arch,
  rounded bonnet, slotted grille with round lamps, curled front wings, cream
  rims with tread, sagging canvas top with rolled side curtains, mirrors,
  number plates, a driver whose hands turn the wheel, marigolds on the nose.
- **People rounded.** The block figures looked wrong beside the new jeep, so
  they were done now: capsule limbs, round heads, hair, feet.
- **Grass.** Swaying tufts within about 58 m (32 m on the lighter preset),
  coloured from the ground under them, with the odd flower.
- **Light.** Warmer, stronger sun; cooler, weaker sky fill; warmer bounce;
  red verges toned down.

Cost on the full preset, headless, in town: draw calls 302 → 351, triangles
766 k → 916 k. Frame time on a real GPU not measured here.

Still weak: trees are dark blobs, buildings are plain boxes, traffic vehicles
are still box-built, water and paddy are untouched. Those are slices 3 to 6.
