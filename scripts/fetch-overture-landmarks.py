#!/usr/bin/env python3
"""
Downloads the outlines of the town's public landmarks from Overture Maps and
writes data/raw/landmarks.json.

    pip install pyarrow shapely
    python3 scripts/fetch-overture-landmarks.py [release]

Only the places listed in WANTED are kept, and only public landmarks belong
there (the brief allows their real names; shops stay fictional).

Outlines: (c) OpenStreetMap contributors, ODbL 1.0, via Overture Maps.
The Jain temple has no outline in OpenStreetMap's Overture extract; its
position comes from the Overture places theme (Meta, CDLA Permissive 2.0).
"""
import json, os, sys
from pathlib import Path
from urllib.parse import urlparse

import pyarrow.dataset as ds
import pyarrow.compute as pc
from pyarrow import fs
from shapely import wkb

RELEASE = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"
WEST, SOUTH, EAST, NORTH = 76.235, 11.645, 76.285, 11.685  # keep in sync with scripts/lib/area.ts
OUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "landmarks.json"

# id, what to build, name shown in the game, (theme, type), exact name in the data
WANTED = [
    ("jain-temple", "jain", "Jain Temple", ("places", "place"), "Jain Temple, Sulthan Bathery"),
    ("bus-stand", "busstand", "Town Bus Stand", ("base", "infrastructure"), "Sultan Bathery Town Bus Stand"),
    ("cathedral", "church", "St. Mary's Cathedral", ("buildings", "building"), "Saint Mary's Orthodox Cathedral Sultan Bathery"),
    ("mariyamman", "temple", "Sree Mariyamman Temple", ("buildings", "building"), "Sree Mariyamman Kshetram"),
    ("masjid", "mosque", "Vellimad Juma Masjid", ("buildings", "building"), "Vellimad Juma Masjid"),
    ("stadium", "stadium", "Municipal Stadium", ("base", "land_use"), "Municipal Stadium"),
    ("ksrtc", "busstand", "KSRTC Bus Station", ("base", "infrastructure"), "KSRTC Bus Station"),
]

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
q = lambda v: round(v * 1e7)
tables = {}
out = []
for lid, kind, title, (theme, typ), name in WANTED:
    if (theme, typ) not in tables:
        d = ds.dataset(f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={typ}/", filesystem=s3, format="parquet")
        tables[(theme, typ)] = d.to_table(columns=["geometry", "names", "sources"], filter=flt).to_pylist()
    hit = [r for r in tables[(theme, typ)] if ((r.get("names") or {}).get("primary") or "") == name]
    if not hit:
        print(f"MISSING: {name}")
        continue
    # The same name can sit on a stop marker and on the outline: take the outline.
    hit.sort(key=lambda r: wkb.loads(r["geometry"]).geom_type != "Polygon")
    r = hit[0]
    g = wkb.loads(r["geometry"])
    src = ((r.get("sources") or [{}])[0] or {}).get("dataset") or "?"
    item = {"id": lid, "kind": kind, "name": title, "source": src, "lon": q(g.centroid.x), "lat": q(g.centroid.y), "ring": []}
    if g.geom_type == "Polygon":
        for x, y in list(g.exterior.coords)[:-1]:
            item["ring"] += [q(x), q(y)]
    out.append(item)
    print(f"{title:28s} {g.geom_type:8s} {src}")

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({"source": f"Overture Maps {RELEASE}", "landmarks": out}, separators=(",", ":")))
print(f"Wrote {OUT} ({len(out)} landmarks)")
