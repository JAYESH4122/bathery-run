# Plan for milestone 6: landmarks

(`plan-6.md` is the graphics pass that came first; this is the milestone the
brief numbers 6.)

## The brief

"Hand-built models for the Jain temple, bus stand and three or four other
recognisable places, from /reference photos." And: "Landmark look and street
style: photos and video the owner will supply in /reference. Until then, use
tasteful placeholders."

There is no `/reference` folder yet. So these are placeholders: the right
kind of building, in the regional style, on the real spot. They are not
likenesses, and the game says so in its credits.

## Which places

| Landmark | Where from |
| --- | --- |
| Jain Temple | position only, Overture places (Meta, CDLA Permissive 2.0) |
| Town Bus Stand | outline, OpenStreetMap |
| St. Mary's Cathedral | outline, OpenStreetMap |
| Sree Mariyamman Temple | outline, OpenStreetMap |
| Vellimad Juma Masjid | outline, OpenStreetMap |
| Municipal Stadium | outline, OpenStreetMap |

One temple, one church and one mosque besides the Jain temple, so no faith is
singled out. Real names are used, as the brief allows for public landmarks.

## Approach

1. **Pipeline.** `fetch-overture-landmarks.py` pulls the six outlines.
   `build-landmarks.ts` turns each into a rectangular plot facing its nearest
   road and writes `public/world/landmarks.json`. `build-buildings.ts` then
   leaves those plots empty.
2. **Level ground.** The land flattens each plot and eases back to the natural
   slope over 9 m, before roads and water are cut, so terrain, physics, trees
   and people all agree without special cases.
3. **Models in code.** A small kit (blocks, columns, domes, pitched and
   pointed roofs, arches, walls that stop for roads) and one builder per
   place. One mesh and one draw call each; solid parts become box colliders.
4. **In the game.** Plots on the minimap, the landmark's name on the street
   banner when you are beside it, windows and lamps that light after dark.

## Tone

Places of worship are walled, with their gates shut or too narrow to matter,
and nothing sends the player in. No mission uses them.

## Risks

- **No photos.** The models cannot be faithful. Stated, not hidden.
- **The Jain temple is not in OpenStreetMap's extract.** Its position comes
  from another dataset and is approximate; the plot is brought up to the road.
- **Levelling could disturb roads or the mission route.** Checked by tests.
- **Cost.** Six always-present meshes; budget under 40,000 triangles in all.

## Verification

Screenshots of each from above, from the street, and at night; a drop test
that the jeep rests on a platform; unit tests for the plots, the levelling,
the models staying on their plots and off roads; the full suite and build.

## Outcome

Built as planned. Six plots; 15 generic buildings removed from them. The
models total about 12,000 triangles and 6 draw calls, with a few hundred box
colliders. 62 tests pass. The build is still 6.1 MB.

Weak points:

- They are placeholders. With photos, each builder is 40 to 60 lines to redo.
- The cathedral and the stadium stand 30 to 40 m from their nearest mapped
  road, across open ground.
- The masjid's plot is small (20 m) and was moved 10 m to clear two roads.
- The chase camera does not yet avoid landmark walls as it does buildings.
- Name boards are blank; the name shows on the HUD instead.
- The KSRTC bus station, the second big stand in town, is not built.

## Tuning pass

- **Name boards.** Each landmark has a blue board with its name in Malayalam
  and English, drawn from one small texture.
- **Ways in.** A gravel path now runs from each gate that stands back from
  its road (cathedral, stadium and others) to the carriageway. Trees and
  walkers keep off it.
- **Camera.** The chase camera pulls in at landmark walls, as it does for
  ordinary buildings.
- **Bus stand.** A roadside bus-stop shelter from the map data stood in the
  middle of the yard and blocked the way in. Roadside shelters are now kept
  off landmark plots. A scripted drive from the road now goes right through
  the yard to the shelter.

Still weak: the models are placeholders; the Malayalam on the boards wants a
native reader's check; the KSRTC station is not built; the jeep can drive
through the waiting shelter between its posts.

## Second tuning pass

- **Night.** The fronts of the cathedral, gate tower, shrine, masjid and
  Jain temple are softly floodlit after dark. Gates have lamps, and the
  temple's lamp tower carries rows of flames.
- **Bus stand.** Passengers wait along the platform. The benches are solid,
  so the jeep can no longer drive straight through the shelter.
- **Masjid.** The compound wall is a little taller so the board sits clear
  of the grass.

## KSRTC Bus Station

Added as a seventh landmark from its OpenStreetMap outline: an 80 by 69 m
yard on the Sulthan Bathery - Pulpally road. A long white block with a red
band and an office over the middle, a wide platform roof with bay numbers
and benches, four buses in the bays, a workshop shed with a bus inside, an
enquiry booth and yard lights. The natural ground falls 5.6 m across the
plot, so the yard is cut into the slope on one side and built up on the
other.

## Third tuning pass

- **Greenery.** Shade trees and coconut palms stand in the compounds: a
  peepal on a stone platform in the temple yard, palms by the cathedral and
  masjid, a row of trees along the stadium, hedges beside the Jain temple.
- **Yards.** The temple yard is swept sand, the masjid's is paved, and the
  cathedral has a paved forecourt.
- **KSRTC edges.** Checked from outside on all three closed sides: the wall
  meets the eased ground with no gaps.
