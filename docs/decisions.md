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

## Milestone 2

- **Terrain from Copernicus GLO-30, smoothed, stored at 30 m, sampled bicubically.**
  It is a surface model (tree tops and roofs included), so it is blurred with a
  1.1-cell Gaussian. Real relief in the play area is 788 m to 927 m; no vertical
  exaggeration. A 2.4 km margin outside the play area becomes the horizon.
- **ESA WorldCover added as a source (via Overture land_cover, CC BY 4.0).**
  OpenStreetMap land use covers only part of the area. WorldCover says 68 % of
  the play area is tree cover; outside the wildlife reserve that is treated as
  "grove" (homestead plantation), inside it as forest. Credits updated.
- **One height function, `Land.heightAt`.** Smoothed DEM plus small noise, cut
  along streams and ponds, then benched flat under roads with a 3 m verge and a
  14 m embankment. Terrain mesh, road ribbons, physics, trees and camera all
  read it. Nothing stores a second copy of "where the ground is".
- **Road heights are solved on the road graph in the pipeline.** Each stored
  point (one at least every 12 m) is pulled toward the terrain and toward its
  neighbours; unconnected roads within 7 m are tied; points over water are
  lifted 0.6 m clear. Result: max gradient 25 %, 7.7 km steeper than 10 %,
  largest cut or fill 8.3 m.
- **Roads mix by inverse square distance where their benches overlap.** A
  sharper mix left ledges where a steep side road met a main road; the soft mix
  turns them into landings.
- **The ground beside a road is 12 cm lower than the road; wheel rays add it
  back on the carriageway.** That gap is what stops grass showing through
  asphalt on a 4 m terrain grid. Where two roads at different heights squeeze
  the ground into a kink (71 of 222,000 sampled points) the ribbon is drawn
  over the mesh instead.
- **Roads are drawn after the terrain without writing depth, in rank order.**
  Overlapping ribbons, junction discs, fillets and paint never z-fight with each
  other; the terrain underneath provides the depth for everything else.
- **Near ring of 128 m tiles at 4 m, whole map at 32 m beyond.** Roads, water
  and posts are drawn only on the near ring and dissolve (dithered) before its
  edge, because a 32 m mesh cannot hold a road bench. Near radius is 896 m on
  desktop, 448 m on phones or with `?low`. Median tile build is 1.2 ms (p95
  4 ms), capped at 3 ms of building per frame.
- **Terrain triangles are split the way Rapier's heightfield splits them.**
  Found by test: with the other diagonal the collider and the drawn ground
  differed by up to 14 cm on slopes.
- **Physics ground exists only under the jeep** (3 x 3 tiles of heightfield
  plus tree trunks). Nothing else moves yet; M4 traffic will need its own
  ground query rather than colliders everywhere.
- **Tyre forces act in the contact plane, from the ray's hit normal.** Flat
  ground numbers are unchanged from M1 (checked with `npm run telemetry`).
- **Hill hold.** With no pedal and under about 1 km/h the tyres cancel gravity
  along the slope, so the jeep stays parked on a 25 % road. Without it the
  velocity-based tyre model creeps downhill.
- **Streams are fords, not channels.** A 2.6 m stream cannot be cut into a 4 m
  grid, so streams get a flat floor 12 cm under the water surface, like a road
  bench. Ponds have a real shelving bed (1.1 m deep); sitting in one resets the
  jeep.
- **Trees are one merged mesh per tile, three kinds (broadleaf, palm, shrub),
  seeded by tile.** Density comes from the zone. They shrink into the ground at
  the edge of the tree radius instead of popping; beyond it the ground shader
  dapples the hills so they still read as wooded.
- **Shadow area grown from 9 m to 48 m around the jeep on desktop** (2048 map,
  texel-snapped) so trees shade the road. Phones keep the small jeep-only
  shadow.
- **World data is 700 KB raw** (roads 324, terrain 208, water 137, zones 14).
  Total build is 5.5 MB, 1.9 MB of JavaScript gzipped.

## Milestone 3: the town

- **Footprints: Overture buildings, 13,487 in the bbox** (373 from
  OpenStreetMap, 13,114 from Google Open Buildings). The pipeline keeps 12,780:
  358 slivers under 14 m2, 329 that sit on a carriageway even after shrinking,
  6 in water and 14 open shelters are dropped; 833 are pulled back from a road.
  `buildings.bin` is 377 KB. No names are read from the data at any point.
- **What a building is comes mostly from where it stands.** Only 228
  footprints carry a type. The rest are decided from the footprint's seed, its
  size and its road: plots facing a bigger road near the centre become shops,
  very large ones halls, tiny ones sheds, the rest houses. Result: 10,679
  houses, 815 shops, 1,055 sheds, 215 halls, 16 places of worship.
- **Places of worship, schools and hospitals are plain, quiet buildings** with
  no shutters or signboards. Real landmark models are milestone 6.
- **A few quads per building; the wall shader draws the rest.** Windows,
  doors, shutters, shop interiors, roof tiles and monsoon stains are computed
  in the fragment shader from each wall's own coordinates. The whole town is
  315,000 triangles (about 25 per building) and one draw call per tile, and
  detail stays sharp up close. Median tile build 0.2 ms, worst 2 ms.
- **Buildings sit level at their highest corner**, with the walls running down
  the slope as a bare plinth. No terrain flattening for 12,780 plots.
- **Flat concrete roofs with parapets and water tanks by default; tiled hipped
  roofs only on plain rectangles** (3,633 of them), where a hip roof can be
  built without a straight-skeleton solver.
- **Shop names are invented by pairing a made-up name with a trade** (24 x 20
  lists, 63 signs drawn), Malayalam over English, painted to one texture at
  load. Noto Sans Malayalam (OFL, 24 KB) is bundled because many desktops have
  no Malayalam font. Names that match well-known brands were kept out of the
  lists by hand.
- **Street furniture: 3,154 electric poles with three sagging wires, and 30
  bus shelters at the 33 mapped stops** (3 had no room). Poles go on asphalt
  roads of residential rank and up, every 44 m, on whichever side is clear.
  Wires are GL lines and are only drawn within 340 m.
- **Solid town: one triangle-mesh collider per tile** for walls, poles and
  shelter walls, present only on the 3 x 3 tiles around the jeep, like the
  ground. Tested: full throttle into a wall ends outside the building.
- **The chase camera slides in rather than looking through a building**, using
  the footprints directly (no physics ray, so trees don't make it twitch).
- **Trees no longer grow through buildings**, and town ground is broken into
  earth yards and weedy plots instead of one tan colour.
- **Performance pass.** Distant wires and water chunks are skipped (about 200
  fewer draw calls in town). A town-centre view is now about 280 draw calls and
  600,000 triangles in the scene, of which the town is 60,000; trees (450,000)
  and ground (470,000) remain the big costs. Real GPU frame time is still
  unmeasured: the build container has no GPU.
- **Not done: buildings beyond the near ring.** They would float or sink on the
  coarse far terrain, which has no road benches. Buildings stop at 896 m
  (448 m on phones).

## Milestone 4: one great mission

- **The mission is "The Payasam Run".** Carry three open pots of payasam from
  an invented provision store to an invented wedding hall on Kuppady Road
  before lunch is served. Chosen because the stakes are the driving itself:
  the cargo punishes exactly the things the jeep makes tempting. Everyone in
  it is fictional, nobody is a villain, and the twist is the weather.
- **Spill model: a damped slosh, not a g-meter.** The payasam is a
  second-order system (0.85 Hz, damping 0.5) driven by the jeep's filtered
  acceleration; what goes over a 0.66 g rim is lost. Steady, smooth inputs
  settle; sawing at the controls builds a wave. The rim is set so a
  full-throttle launch on a keyboard just stays in the pot, while full braking
  (0.9 g) or cornering on the limit does not.
- **Calibrated by a scripted driver, not by guesswork.** Tests play the whole
  mission: a careful driver cruising at 48 km/h arrives with 89 % and 37 s in
  hand; a rough one loses everything in about 150 s; one who dawdles at
  17 km/h is too late. The 7.5 minute limit comes from those runs. A person
  will be quicker through bends than the script, so the limit may prove
  generous; that needs playing.
- **The twist is a real tree on a real road.** It is across Kuppady Road from
  the moment the pots are loaded. The phone rings when the planned route runs
  past it within about 430 m (or the jeep gets within 150 m by any road), the
  segment is blocked in the road graph, and the guide line re-plans through
  lanes that add about 1.1 km. The spot was chosen by script: far enough along
  to matter, with a detour that turns off ahead rather than needing a U-turn.
- **Three endings by result**, plus running out of payasam or time on the way.
  Failure is gentle and offers another go.
- **Route-finding is Dijkstra over junctions** with blockable segments,
  re-run from the jeep's position every 1.2 s (well under a millisecond), so
  the guide line is always "from here".
- **Minimap: the whole road map painted once to an off-screen canvas**, then
  the part round the jeep copied, rotated heading-up, every other frame.
- **Traffic follows the road graph on the left of its road.** Each vehicle
  holds a gap, eases off for junctions, prefers bigger roads at each turn, and
  stops for the jeep rather than run into it. Buses pull up at the mapped
  stops. Three instanced meshes (car, auto-rickshaw, bus); solid kinematic
  bodies only within 55 m of the jeep. 26 vehicles on desktop, 12 on phones.
  Cost about 0.1 ms a frame.
- **Traffic does not overtake, signal or give way by rule.** It queues. Good
  enough as moving obstacles; proper junction behaviour is not attempted.
- **Pedestrians cannot be hit.** They are not physical, they keep to the
  verge, and they step back from a jeep that comes close. This is the tone
  rule made mechanical. 34 on desktop, 14 on phones, plus people standing at
  bus shelters and the two characters at the shop and the hall.
- **Footpaths: 25.6 km of paved strip** along town streets of unclassified
  rank and up, broken at side roads and where a building crowds the kerb.
  Drawn only, no kerb collision.
- **Vehicles and people are box-built placeholders**, in the same style as the
  jeep. Buses carry no operator name or livery from life.

## Milestone 4 tuning

Done without a human at the controls, so by modelling one: a scripted
"keyboard driver" whose every control is on or off, alongside the smooth
analog one. Before tuning, the keyboard driver could not get the best ending
at any pace, and lost most of the payasam at 55 km/h.

- **Keyboard pedals now ramp** (throttle 0.18 s, brake 0.3 s to full, 0.1 s to
  release). A tap is a dab, a hold is the full pedal. This changes the feel of
  the jeep everywhere, not just in the mission; the constants are in
  `src/input/ramp.ts` if it feels soft.
- **Spill is quadratic over the rim** (rim 0.7 g, 60 %/s per g squared). A lap
  over the edge costs a percent or two; a real wave still costs a lot. The
  linear version punished small, unavoidable overshoots too hard.
- **Clock 8.5 minutes, was 7.5.** The keyboard driver at a careful 45 km/h
  needs 461 s.
- **Where that leaves it** (payasam left, time): smooth 48 km/h 98 %, 413 s;
  keyboard 45 km/h 90 %, 461 s; keyboard 55 km/h 46 % (the middle ending);
  flat out, empty in 168 s. Both keyboard results are now tests.
- **Retry starts loaded outside the shop**, facing the route, rather than
  repeating the drive to the pickup. "Restart the job" in the pause menu still
  starts from the beginning.
- **A spill is now seen and explained**: pale blobs fly from the back of the
  jeep, and the first spill of a run shows a one-line hint. One-minute and
  lunch-has-started notices are shown once each.
- **Traffic gives way at junctions**: whoever is nearer the middle goes first,
  and nobody waits more than 4 s. Overlapping vehicles fell to 13 pair-frames
  in 1.5 million in the test.
- **Resetting or restarting clears traffic within 12 m** of where the jeep is
  set down.
- **The tip is capped at ₹400.**

### Second tuning pass

- **Traffic drives round a jeep that sits in the lane.** After about a second
  and a half behind a stationary jeep, a vehicle checks nothing is coming,
  pulls out, passes at walking pace and pulls back in. On a road too narrow to
  pass it still waits. This matters most while loading at the shop and the
  hall, where a queue used to build. In the test, five vehicles pass a parked
  jeep in four minutes with at least 0.9 m to spare.
- **Spilled payasam is drawn as cream drops** thrown out of the sides of the
  load bed, with gravity. The first version used the smoke sprite and could
  not be seen.
- **The result card remembers your best delivery** on this device (most
  payasam, then quickest) and says when it is beaten. It gives a skilled
  driver something to chase without tightening the rules for everyone else.

## Milestone 5: atmosphere

- **One object owns the hour and the weather** (`Atmosphere`), with no scene
  or DOM in it, so it is tested on its own. Everything else reads from it:
  sky, sun and moon, fog, lamps, rain, grip, ambience, music.
- **A day takes 24 minutes; the game opens at 10:12 am in mist that clears.**
  Mist is the Wayanad signature, so it is the first thing seen, and it lifts
  within the first minute or two so it never hides the first drive.
- **The mission no longer names an hour.** "Lunch is at one" could not be true
  at every time of day, so Ammini chechi now says the feast is about to begin
  and that they are laying the leaves.
- **Weather drifts on its own**: clear spells, mist (likelier around dawn and
  after dark) and showers, each lasting two and a half to five and a half
  minutes. Cloud builds before rain starts; roads wet in about twenty seconds
  and take about two minutes to dry.
- **The sun's path is tilted to 24°, not the real 11.7°**, so there is still a
  shadow to see at noon.
- **Night is a deep blue, not black.** The moon and sky keep enough light to
  drive by without headlights, because a game you cannot see is not
  atmosphere.
- **Only one real light: the jeep's headlamps** (a spotlight, no shadow).
  Street lamps (about a thousand, on every third pole) and traffic headlamps are
  a glow sprite plus an additive pool painted on the ground. Lit windows, shop
  fronts and signboards are drawn by the existing facade shader. Total cost:
  seven draw calls.
- **Rain is 4,200 streaks in a box round the camera** (1,600 on the low
  preset), positioned entirely in the vertex shader. It slants with a gusting
  wind and with the jeep's own speed.
- **Wet roads are darker, mirror the sky at a low angle, and puddle.**
  Asphalt loses 10 % of its grip when soaked; dirt 16 %; open ground 14 %.
  Both scripted drivers still win the mission on a wet road (99 % and 93 %
  of the payasam delivered).
- **Lightning is a flash in the sky and ambient light, then thunder** delayed
  by its distance. No bolt is drawn.
- **All sound is synthesised in the browser. No recordings.** This keeps the
  download unchanged and removes every licensing question. The cost is
  realism: the engine in particular sounds like a synthesiser's idea of a
  diesel. If that is not good enough, the fix is licensed recordings, and
  choosing sources is the owner's decision.
- **Ambience**: rain in three bands plus drops on the canvas top, thunder,
  small birds and a koel by day (busiest at first light), crickets at night,
  frogs when it is wet, a low hum when traffic is near.
- **Horns come from being in the way**: a vehicle held up behind the jeep
  sounds its horn once before pulling out, and again if still stuck. Autos
  peep, buses blare, cars beep. Placed left or right by where they are.
- **Music is generated note by note**, not composed and recorded: a drone, a
  plucked string (Karplus-Strong), a flute-like voice that answers it, and
  soft hand-drum strokes when there is a job on. Five-note scales: a bright
  one by day, a darker one at night and in rain. It gets faster and busier
  in the last minute. It quotes no existing song or composition.
- **The composer is separate from the synthesiser**, so its rules (stay in
  the scale, come home at the end of an answering phrase, bring the drum in
  for the mission) are unit tested.
- **Levels were set by measurement**: each bus rendered offline. Music sits
  around -25 dBFS RMS, heavy rain around -28, everything together peaks at
  -3.6 with no clipping. A limiter on the master catches coincidences.
- **The result card no longer stops the sound**: the jeep goes quiet, the
  world and the music carry on, and a short figure marks the ending.
- **Sound and music volume, time and weather are in the pause menu**; volumes
  are remembered on the device.

### Atmosphere tuning pass

- **Pause menu and result card now fit a phone held sideways.** Adding the
  settings had pushed "Restart the job" and "Credits" off the bottom of the
  screen. On short screens both cards go wider and flatter; checked at 360 and
  320 px high.
- **Vehicles and people are lifted out of silhouette after dark** by a small
  warm glow tied to the lamp switch, standing in for the street light the
  painted lamps cannot cast on them.
- **Raindrops land**: rings spread on the tarmac near the camera while it
  rains, drawn in the road shader.
- **The engine has diesel clatter**: a band of noise gated at the firing
  rate, loudest at idle and under load low down. The tone underneath was
  turned down to make room. Measured at -30 dBFS at idle to -22 flat out,
  against music at -27 to -23, so neither buries the other.

## Graphics realism pass (plan 6)

- **Asked for "like GTA"; answered with rendering, not assets.** The game has
  no artist and a 10 MB first load, so the pass targets what code can do:
  HDR with bloom and a colour grade, sky reflections, and vehicles with real
  curvature. Authored, textured models are the next step and need the owner
  to choose a model source with a clear licence.
- **Only paint, glass and chrome reflect the sky.** A scene-wide environment
  map turned the tarmac blue; reflections are assigned material by material.
- **By day only true highlights bloom**; the threshold drops at night so
  lamps and wet roads glow.
- **The film pipeline is full-preset only.** Phones and `?low` draw straight
  to the screen; `?post=0` switches it off anywhere.
- **Landmarks move to the milestone after this one.**

## Milestone 6: landmarks

- **Placeholders, said plainly.** No `/reference` photos exist, so the six
  landmarks are the right kind of building in the regional style on the real
  spot, not likenesses. The credits say so.
- **Six places: the Jain temple, the town bus stand, a cathedral, an Amman
  temple, a mosque and the municipal stadium.** One church, one temple and
  one mosque, chosen from those with outlines in the map data.
- **The Jain temple's position comes from Overture places (Meta, CDLA
  Permissive 2.0)** because OpenStreetMap's extract has no outline for it.
  The licence is clear and it is credited. The point is approximate, so the
  plot is slid 36 m to stand by the main road.
- **Plots are levelled in the land itself**, before roads and water are cut.
  One change, and the terrain mesh, physics, trees and walkers all follow.
- **Models are code, one mesh each**, built from a small kit. Solid parts
  are box colliders, so the jeep stops at walls and can stand on a platform.
- **The bus stand keeps its real service road.** Its yard is paved under
  the road and every taller piece is left out where a road runs.
- **Worship places are closed and walled.** The temple gate is shut; no
  mission goes near any of them.
- **Landmark names replace the street name on the banner** when you are
  within 25 m, and plots are drawn on the minimap.
- **Tuning: boards, paths, camera.** Name boards carry Malayalam and English
  from one shared texture. Gates set back from a road get a gravel path.
  The chase camera treats tall landmark walls like buildings. Roadside bus
  shelters are not placed on landmark plots.
- **KSRTC Bus Station added as a seventh landmark.** It is a public
  transport station, so its real name is used. It has its own model rather
  than a copy of the town stand.

## Milestone 7: content and polish

- **Three new jobs as data, one class.** `Delivery` reads a job description:
  stops, clock, how the load behaves, the lines, the endings. The Payasam Run
  keeps its own class because of the fallen tree.
- **Each job tests a different habit.** Payasam: smooth inputs. Match Day:
  pace. Eggs: slowing for rough ground. The Last Bus: gentleness on a wet
  road at night. The same load model serves all four with different numbers.
- **No job goes to a place of worship.** A test checks every stop is at
  least 60 m from one.
- **Reputation is the best stars on each job, added up.** Replaying can only
  raise it. Jobs open at 1, 3 and 5 stars so one good run always opens the
  next.
- **Rupees are a running total, not a currency.** A shop would be a new
  system; cut for now.
- **Jobs are taken from a board in the pause menu.** You then drive to the
  pickup. Job-givers standing in the world would be nicer and is left for
  later.
- **One save, in local storage, versioned and read defensively.** No
  accounts, no network. Reset keeps settings.
- **Onboarding is five prompts cleared by doing**, never a pause or a wall
  of text. It can be replayed from settings.
- **Accessibility options chosen for a driving game:** reduced motion,
  larger text, high contrast, relaxed timers, slower dialogue. Reduced
  motion follows the system setting on a first run.
- **Graphics detail applies on the next load.** Switching it live would
  mean rebuilding the world.
- **Jobs with their own hour and weather** (dawn mist, night rain) set them
  on start and put the old ones back once the screen is covered.
- **Static hosting:** relative paths, an icon and a web manifest; no
  service worker, so there is no stale-cache problem to manage.

## Milestone 8: the look

- **Stylised, not photoreal.** The budget (60 fps mid-range laptop, under
  10 MB, everything made in code) rules out realism; a held style does not.
- **Jeep first, because it is on screen every second.** Built from extruded
  profiles and lathed wheels, not boxes. A generic hill jeep, no maker's
  design; the registration is invented.
- **Grass is built on the CPU a 24 m cell at a time** from the same height
  and colour lookups as the ground, so it always sits on it and matches it.
  It shrinks with distance in the shader, so its edge is never seen.
- **People were rounded ahead of plan** because the new jeep showed them up.
- **Photographed ground textures (Poly Haven, CC0).** A change from "all
  made in code", made because the owner judged the code-only ground not
  real enough. CC0 keeps the licence clear; files are committed, never
  fetched at play time.
