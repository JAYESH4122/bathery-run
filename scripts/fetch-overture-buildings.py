#!/usr/bin/env python3
"""
Downloads building footprints and bus stops for the play area from Overture
Maps and writes data/raw/buildings.json (compact: lon/lat as 1e-7 degree ints).

    pip install pyarrow shapely
    python3 scripts/fetch-overture-buildings.py [release]

Overture buildings merge OpenStreetMap (ODbL 1.0) with Google Open Buildings
(CC BY 4.0 / ODbL 1.0). Bus stops are OpenStreetMap (ODbL 1.0).
Names are deliberately NOT stored: every shop in the game is fictional.
"""
import json, os, sys, collections
from pathlib import Path
from urllib.parse import urlparse

import pyarrow.dataset as ds
import pyarrow.compute as pc
from pyarrow import fs
from shapely import wkb

RELEASE = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"
WEST, SOUTH, EAST, NORTH = 76.235, 11.645, 76.285, 11.685  # keep in sync with scripts/lib/area.ts
OUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "buildings.json"

opts = dict(anonymous=True, region="us-west-2")
proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
if proxy:
    u = urlparse(proxy)
    opts["proxy_options"] = {"scheme": u.scheme, "host": u.hostname, "port": u.port}
s3 = fs.S3FileSystem(**opts)
flt = (
    (pc.field("bbox", "xmin") <= EAST) & (pc.field("bbox", "xmax") >= WEST)
    & (pc.field("bbox", "ymin") <= NORTH) & (pc.field("bbox", "ymax") >= SOUTH)
)


def read(theme, typ, cols):
    d = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={typ}/", filesystem=s3, format="parquet")
    return d.to_table(columns=[c for c in cols if c in d.schema.names], filter=flt).to_pylist()


q = lambda v: round(v * 1e7)
buildings, sources = [], collections.Counter()
for r in read("buildings", "building", ["id", "geometry", "subtype", "class", "height", "num_floors", "sources"]):
    g = wkb.loads(r["geometry"])
    polys = [g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))
    src = ((r.get("sources") or [{}])[0] or {}).get("dataset") or "?"
    for k, poly in enumerate(polys):
        if poly.geom_type != "Polygon" or poly.is_empty:
            continue
        c = poly.centroid
        if not (WEST <= c.x <= EAST and SOUTH <= c.y <= NORTH):
            continue
        sources[src] += 1
        buildings.append({
            "id": r["id"] + (f"#{k}" if k else ""),
            "kind": r.get("subtype") or "",
            "class": r.get("class") or "",
            "height": r.get("height"),
            "floors": r.get("num_floors"),
            "osm": src == "OpenStreetMap",
            "ring": [v for x, y in list(poly.exterior.coords)[:-1] for v in (q(x), q(y))],
        })

stops = []
for r in read("base", "infrastructure", ["id", "geometry", "subtype", "class"]):
    if r.get("class") in ("bus_stop", "bus_station", "stop_position", "platform"):
        c = wkb.loads(r["geometry"]).centroid
        if WEST <= c.x <= EAST and SOUTH <= c.y <= NORTH:
            stops.append({"class": r["class"], "lon": q(c.x), "lat": q(c.y)})

OUT.write_text(json.dumps({
    "source": f"Overture Maps {RELEASE} buildings (OpenStreetMap ODbL; Google Open Buildings CC BY 4.0) and base/infrastructure (OpenStreetMap ODbL)",
    "buildings": buildings,
    "stops": stops,
}, separators=(",", ":")))
print(f"Buildings: {len(buildings)} {dict(sources)}")
print(f"Bus stops: {len(stops)} {dict(collections.Counter(s['class'] for s in stops))}")
print(f"Saved -> {OUT} ({OUT.stat().st_size // 1024} KB)")
