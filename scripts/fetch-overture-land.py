#!/usr/bin/env python3
"""
Downloads water, land use and land cover for the play area from the Overture
Maps base theme and writes data/raw/land.json (GeoJSON-like, clipped to the
bbox plus a margin). Also reports how many building footprints Overture has.

    pip install pyarrow shapely
    python3 scripts/fetch-overture-land.py [release]

water, land_use, land: (c) OpenStreetMap contributors, ODbL 1.0.
land_cover: derived from ESA WorldCover (c) ESA WorldCover project, CC BY 4.0.
Both via Overture Maps Foundation.
"""
import json, os, sys
from pathlib import Path
from urllib.parse import urlparse

import pyarrow.dataset as ds
import pyarrow.compute as pc
from pyarrow import fs
from shapely import wkb
from shapely.geometry import box, mapping

RELEASE = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"
WEST, SOUTH, EAST, NORTH = 76.235, 11.645, 76.285, 11.685  # keep in sync with scripts/lib/area.ts
MARGIN = 0.024
OUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "land.json"

opts = dict(anonymous=True, region="us-west-2")
proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
if proxy:
    u = urlparse(proxy)
    opts["proxy_options"] = {"scheme": u.scheme, "host": u.hostname, "port": u.port}
s3 = fs.S3FileSystem(**opts)

w, s, e, n = WEST - MARGIN, SOUTH - MARGIN, EAST + MARGIN, NORTH + MARGIN
clip = box(w, s, e, n)
flt = (
    (pc.field("bbox", "xmin") <= e) & (pc.field("bbox", "xmax") >= w)
    & (pc.field("bbox", "ymin") <= n) & (pc.field("bbox", "ymax") >= s)
)


def read(theme, typ, cols):
    d = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={typ}/", filesystem=s3, format="parquet")
    return d.to_table(columns=[c for c in cols if c in d.schema.names], filter=flt).to_pylist()


features = []
for typ in ["water", "land_use", "land_cover", "land"]:
    rows = read("base", typ, ["id", "geometry", "subtype", "class", "names", "is_intermittent", "cartography"])
    kept = 0
    for r in rows:
        # WorldCover also ships coarse overview polygons for low zooms; skip those.
        if typ == "land_cover" and ((r.get("cartography") or {}).get("max_zoom") or 15) < 10:
            continue
        g = wkb.loads(r["geometry"]).intersection(clip)
        if g.is_empty:
            continue
        features.append({
            "layer": typ,
            "subtype": r.get("subtype"),
            "class": r.get("class"),
            "name": (r.get("names") or {}).get("primary"),
            "intermittent": bool(r.get("is_intermittent")),
            "geometry": mapping(g),
        })
        kept += 1
    print(f"{typ:11s} {kept}")

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({
    "source": f"Overture Maps {RELEASE} base theme (OpenStreetMap ODbL; land_cover from ESA WorldCover CC BY 4.0)",
    "features": features,
}))
print(f"Saved {len(features)} features -> {OUT} ({OUT.stat().st_size // 1024} KB)")

bflt = (
    (pc.field("bbox", "xmin") <= EAST) & (pc.field("bbox", "xmax") >= WEST)
    & (pc.field("bbox", "ymin") <= NORTH) & (pc.field("bbox", "ymax") >= SOUTH)
)
b = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme=buildings/type=building/", filesystem=s3, format="parquet")
print(f"Building footprints in the bbox (for milestone 3): {b.count_rows(filter=bflt)}")
