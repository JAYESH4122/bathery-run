# Bathery Run

An open-world jeep game set on the real roads of Sulthan Bathery, Wayanad.
Currently at **milestone 1: drive test** (one jeep, real road network, flat
ground, no buildings).

## Run it

```bash
cd bathery-run
npm install
npm run dev        # then open the URL it prints
```

- `npm run build` / `npm run preview`: production build and local preview.
- `npm test`: handling tests (acceleration, braking, grip, slides, rollover).
- `npm run telemetry`: prints the exact handling numbers for the current tuning.
- Add `?tune` to the URL for a live tuning panel (tyres, slides, engine, camera).
- Add `?perf` or press `F3` for frame time, physics time, draw calls.

Controls: W A S D or arrows, Space handbrake, R reset, C camera, M mute,
P pause. Gamepad and touch are supported.

## Map data

The game never calls a map service. Road data is processed once, offline, into
`public/world/roads.json`:

```bash
npm run world:fetch            # OpenStreetMap via Overpass -> data/raw/
npm run world:build            # data/raw/ -> public/world/roads.json
```

If Overpass is unreachable, `npm run world:fetch:overture` (needs Python and
`pip install pyarrow`) reads the same OpenStreetMap roads from the Overture
Maps transportation dataset instead. The committed data was produced this way.

Map data © OpenStreetMap contributors, ODbL 1.0 (via Overture Maps Foundation).

## Layout

- `scripts/`: offline map pipeline and telemetry.
- `src/vehicle/`: jeep physics (`vehicle.ts`), tuning (`config.ts`), model, effects.
- `src/world/`: road graph, road meshes, ground and sky.
- `src/camera/`, `src/input/`, `src/ui/`, `src/audio/`: what they say.
- `docs/`: plan per milestone and the decisions log.
