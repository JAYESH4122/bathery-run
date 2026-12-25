# Plan 5: atmosphere

Goal: the same town, at any hour and in any weather, with sound. Rain, mist,
day and night, audio and music.

## What gets built

1. **A clock and a weather system** (`src/atmosphere/`). One object owns the
   hour, the cloud cover, the rain and the mist, and blends between states.
   A full day takes 24 minutes. Weather drifts on its own: clear spells, mist
   (likelier around dawn), and showers that build and pass.
2. **Sky and light driven by it.** Sun path for 11.66° N, warm low light at
   both ends of the day, a moon and stars at night, clouds that thicken and
   darken for rain. Fog distance and colour follow mist and rain.
3. **Night in the town.** Lit windows drawn by the existing facade shader,
   street lamps on a share of the poles (a glow and a pool of light on the
   ground), headlights on the jeep (one real spotlight) and on traffic (glow
   and a pool on the road, no real lights).
4. **Rain.** Streaks around the camera, darker and shinier roads, a 10 % loss
   of grip on wet asphalt, the odd flash of lightning.
5. **Sound.** Everything synthesised in the browser: no recordings to license
   or download. Engine as now; rain on the canopy, wind, thunder, birds by
   day, crickets and frogs at night, horns from traffic held up behind you,
   the phone ringing, payasam slopping, a chime at the end.
6. **Music.** Generative, also synthesised: a drone, a plucked string and a
   flute-like voice moving through a pentatonic scale, with soft hand-drum
   strokes during the mission. It is written here, not taken from any song.
7. **Controls.** `T` steps the time of day, `Y` changes the weather (also in
   the pause menu for touch), and the pause menu gets sound and music volume.
   `?time=19&weather=rain` sets them from the address bar.

## Order

Sky and light, then night, then rain and mist, then sound, then music, then
the menu and the write-up. Each step is checked in the browser.

## Risks

- **Frame rate.** One spotlight adds a little to every lit surface; rain adds
  overdraw. Both are scaled down on the low preset. Still unmeasured on a
  real GPU, as with every milestone so far.
- **Nobody here can listen.** I can check that sound plays, is not clipping
  and has the intended loudness balance by rendering it offline. Whether it
  is pleasant is for the owner's ears.
- **Wet grip changes the mission.** The scripted mission runs are repeated on
  a wet road to check it can still be won.
- **Synthesised sound has a ceiling.** If it is not good enough, the fix is
  licensed recordings, which is a decision about sources for the owner.

## Verification

Unit tests for the clock, sun path, weather blending and the music's note
choice. Browser screenshots at dawn, noon, dusk and night, in clear, mist and
rain. Offline renders of the audio for level checks. Draw calls and triangle
counts before and after.

## Outcome

Built as planned, in the planned order. 54 tests pass, including the mission
won on a wet road by both scripted drivers. Sound was checked by rendering it
offline (levels, no clipping) but has not been heard by anyone. Frame rate on
a real GPU is still unmeasured. See `docs/decisions.md`.
