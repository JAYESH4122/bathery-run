#!/usr/bin/env python3
"""
Downloads the Copernicus GLO-30 elevation tile that covers the play area and
crops it to the bbox plus a margin (the margin becomes the hills on the
horizon). Writes data/raw/dem.bin (int16 decimetres, row-major, north to
south) and data/raw/dem.json (grid description).

    pip install rasterio numpy
    python3 scripts/fetch-terrain.py

Source: Copernicus DEM GLO-30 public bucket on AWS (no account needed).
(c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018,
provided under COPERNICUS by the European Union and ESA; all rights reserved.
"""
import json, urllib.request
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import from_bounds

WEST, SOUTH, EAST, NORTH = 76.235, 11.645, 76.285, 11.685  # keep in sync with scripts/lib/area.ts
MARGIN = 0.024  # degrees, about 2.6 km
TILE = "Copernicus_DSM_COG_10_N11_00_E076_00_DEM"
URL = f"https://copernicus-dem-30m.s3.amazonaws.com/{TILE}/{TILE}.tif"

root = Path(__file__).resolve().parent.parent
cache = root / "data" / "cache" / f"{TILE}.tif"
cache.parent.mkdir(parents=True, exist_ok=True)
if not cache.exists():
    print(f"Downloading {URL}")
    urllib.request.urlretrieve(URL, cache)

with rasterio.open(cache) as d:
    win = from_bounds(WEST - MARGIN, SOUTH - MARGIN, EAST + MARGIN, NORTH + MARGIN, d.transform).round_offsets().round_lengths()
    a = d.read(1, window=win)
    t = d.window_transform(win)

# Pixel-centre coordinates of the first sample and the step between samples.
meta = {
    "source": "Copernicus DEM GLO-30 (DSM), tile N11 E076",
    "attribution": "(c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
    "cols": int(a.shape[1]),
    "rows": int(a.shape[0]),
    "lon0": t.c + t.a / 2,
    "lat0": t.f + t.e / 2,
    "dlon": t.a,
    "dlat": t.e,
    "scale": 0.1,
}
out = root / "data" / "raw"
out.mkdir(parents=True, exist_ok=True)
np.round(a / meta["scale"]).astype("<i2").tofile(out / "dem.bin")
(out / "dem.json").write_text(json.dumps(meta, indent=1))
print(f"Saved {a.shape[1]} x {a.shape[0]} samples, {a.min():.0f} m to {a.max():.0f} m -> {out / 'dem.bin'}")
