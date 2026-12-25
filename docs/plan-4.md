# Milestone 4 plan: one great mission

Goal: the town gets a reason to drive through it. One complete delivery
mission with a start, stakes, a twist and an ending, in a town that now has
other people in it: traffic keeping left, pedestrians on footpaths, autos and
buses to work around, and a minimap to find the way.

## The mission: "The Payasam Run"

All people and businesses are invented.

- **Start.** First morning as a jeep driver. Ammini chechi, who runs a
  provision store, flags you down: the caterer's van has broken down and three
  big urulis (bronze pots) of payasam must reach a wedding feast at a hall on
  the far side of town before the lunch is served.
- **Stakes.** A clock (the feast is served at a fixed time) and the cargo:
  open pots of payasam in the back. Hard braking, hard cornering, bumps and
  knocks slop it out. Pay and reputation depend on how much arrives and when.
- **Twist.** Part-way there the phone rings: a tree has come down across the
  road ahead. It really is there, across the road. The marked route re-plans
  through back lanes; the clock does not stop.
- **Ending.** Three endings by result: the feast saved (on time, pots mostly
  full), "there was enough, just" (late or half spilled), and an honest
  failure (too late or nearly empty) with a kind word and a retry. A result
  card shows fare, tip and reputation stars. Then free roam, with replay.

Mission logic is a plain state machine with no DOM or Three.js in it, so a
test can play the whole mission with a scripted driver.

## Systems

- **Routing.** Shortest path over the road graph (Dijkstra on junctions, with
  blocked segments). Used by the mission guide line, the minimap and traffic.
- **Minimap.** Canvas, heading-up, roads pre-drawn once; shows the route, the
  target, traffic and the blocked road.
- **Traffic.** Cars, auto-rickshaws and buses that follow the road graph on
  the left, hold a gap, slow for junctions, stop for the jeep rather than ram
  it, and are solid (kinematic bodies near the player). Spawned and retired
  around the player; drawn as three instanced meshes.
- **Pedestrians.** Walk the verges of town roads; a paved footpath strip is
  added along the main town streets. They are not physical: they step back
  from a jeep that comes too close, so nobody can be hit. A few wait at bus
  shelters.

## Risks
1. *The mission is not fun, only functional.* The spill mechanic has to make
   smooth driving feel different from fast driving. Tune so a clean run at a
   sensible pace keeps over 90 %, a thrash loses half.
2. *The time limit is unfair or trivial.* Set from the scripted driver's time
   plus margin; test both that it can be done and that dawdling fails.
3. *Traffic looks robotic or blocks the mission.* Keep counts modest, never
   spawn in view close to the player, make blocked vehicles wait not push.
4. *Frame cost.* Budget: traffic and pedestrians under 0.5 ms a frame of
   script, 5 extra draw calls.
5. *Tone.* No way to hurt anyone; the twist is weather, not villainy.

## Verification
- `npm test`: routing finds routes and respects blocks; a scripted driver
  completes the mission in time, a slow one fails; rough driving spills more
  than smooth; traffic stays on the left half of its road and on the road;
  pedestrians stay off the carriageway.
- Headless runs: screenshots of each mission beat, minimap, traffic, the
  fallen tree; no console errors; draw calls and script time.
- Real frame rate and "is it fun": owner check.

## Outcome

Built as planned, then tuned (see "Milestone 4 tuning" in
`docs/decisions.md`). After tuning, the scripted careful driver finishes with
98 % of the payasam and 97 s in hand, a keyboard driver with 90 % and 49 s;
the rough one empties the pots in under three minutes; the slow one is late.
40 tests pass. Not verified here: real frame
rate, and whether the mission is fun in the hand. See `docs/decisions.md`.
