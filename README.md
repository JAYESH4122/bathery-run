# Bathery Run

An open-world jeep game set on the real roads of Sulthan Bathery, Wayanad.
All seven milestones of the brief are in. There are four jobs, each asking
for a different kind of careful driving: The Payasam Run, Match Day, Eggs
Before Breakfast and The Last Bus. Stars earned on them add up to a
reputation that opens the next job, fares add up in rupees, and the seven
landmarks are there to be found. Progress and settings are saved in the
browser. A first drive is talked through in five short prompts.

Seven real places stand on their real spots (the Jain Temple, the Town Bus
Stand, the KSRTC Bus Station, St. Mary's Cathedral, Sree Mariyamman Temple,
Vellimad Juma Masjid and the Municipal Stadium). They are stand-ins in the
regional style until reference photos arrive, not likenesses.

## Run it

```bash
npm install
npm run dev        # then open the URL it prints
```

- `npm run build` / `npm run preview`: production build and local preview.
- `npm test`: handling tests (acceleration, braking, grip, slides, rollover),
  terrain tests (collider matches the drawn ground, roads stay above the
  hillside) and hill driving tests on the real map.
- `npm run telemetry`: prints the exact handling numbers for the current tuning.
- Add `?tune` to the URL for a live tuning panel (tyres, slides, engine, camera).
- Add `?perf` or press `F3` for frame time, physics time, draw calls.
- Add `?low` for the phone detail level on a desktop, `?high` for the full
  view on a phone.

Controls: W A S D or arrows, Space handbrake, R reset, C camera, M mute,
P pause. Gamepad and touch are supported.

Settings (start screen or pause menu) cover graphics detail and five
accessibility options: reduced motion, larger text, high-contrast display,
relaxed timers and slower dialogue.

## Put it on the web

The game is a static site: no server code, and no network calls once loaded.

```bash
npm run build
```

Upload the `dist/` folder to any static host. All paths are relative, so it
works from a sub-folder as well as from the root of a domain.

- **Vercel**: `vercel.json` is included; importing the repository is enough.
- **Netlify, Cloudflare Pages**: build command `npm run build`, output `dist`.
- **GitHub Pages**: publish `dist/` (for example from a `gh-pages` branch, or
  with the "Deploy static content" starter workflow pointed at `dist`).

The whole first load is about 6 MB before compression.

## Map data

The game never calls a map service. Everything is processed once, offline,
into `public/world/`:

```bash
npm run world:fetch            # roads: OpenStreetMap via Overpass -> data/raw/
npm run world:fetch:terrain    # Copernicus GLO-30 elevation -> data/raw/dem.*
npm run world:fetch:buildings  # Overture building footprints + bus stops -> data/raw/buildings.json
npm run world:fetch:land       # water, land use, land cover (Overture) -> data/raw/land.json
npm run world:build            # data/raw/ -> public/world/ (terrain, land, then roads)
```

The fetch scripts for terrain and land need Python with
`pip install pyarrow shapely rasterio numpy`. If Overpass is unreachable,
`npm run world:fetch:overture` reads the same OpenStreetMap roads from Overture
Maps instead; the committed data was produced this way. The raw downloads are
committed, so `npm run world:build` works without fetching anything.

- Roads, water, land use: © OpenStreetMap contributors, ODbL 1.0 (via Overture
  Maps Foundation).
- Terrain: Copernicus DEM GLO-30, © DLR e.V. 2010-2014 and © Airbus Defence and
  Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA.
- Land cover: ESA WorldCover 10 m, CC BY 4.0 (via Overture Maps Foundation).
- Building footprints: © OpenStreetMap contributors (ODbL 1.0) and Google Open
  Buildings (CC BY 4.0), via Overture Maps Foundation. Outlines only: no names
  are read from the data, and every shop in the game is invented.
- Signboard font: Noto Sans Malayalam, SIL Open Font License 1.1.
- Ground and road textures (`public/textures/`): Poly Haven, CC0: Leafy Grass,
  Sparse Grass, Red Laterite Soil Stones, Asphalt 02. Downloaded once and
  committed; the game never fetches them from Poly Haven.

## Layout

- `scripts/`: offline map pipeline and telemetry.
- `src/vehicle/`: jeep physics (`vehicle.ts`), tuning (`config.ts`), model, effects.
- `src/world/`: `land.ts` (the one height function), terrain tiles, road graph
  and meshes, water, vegetation, sky.
- `src/camera/`, `src/input/`, `src/ui/`, `src/audio/`: what they say.
- `docs/`: plan per milestone and the decisions log.
