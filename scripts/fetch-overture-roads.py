#!/usr/bin/env python3
"""
Alternative road download for machines that cannot reach Overpass.

Reads the Overture Maps transportation theme (OpenStreetMap roads, republished
under ODbL) straight from its public S3 bucket, keeps the play-area bbox, and
writes data/raw/osm-roads.json in the same shape fetch-osm.ts produces, so
build-roads.ts does not care which one ran.

    pip install pyarrow
    python3 scripts/fetch-overture-roads.py [release]

Data: (c) OpenStreetMap contributors, Overture Maps Foundation. ODbL 1.0.
"""
import json, os, struct, sys
from pathlib import Path
from urllib.parse import urlparse

import pyarrow.dataset as ds
import pyarrow.compute as pc
from pyarrow import fs

RELEASE = sys.argv[1] if len(sys.argv) > 1 else "2026-12-16.0"
WEST, SOUTH, EAST, NORTH = 76.235, 11.645, 76.285, 11.685  # keep in sync with scripts/lib/area.ts
OUT = Path(__file__).resolve().parent.parent / "data" / "raw" / "osm-roads.json"

opts = dict(anonymous=True, region="us-west-2")
proxy = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
if proxy:
    u = urlparse(proxy)
    opts["proxy_options"] = {"scheme": u.scheme, "host": u.hostname, "port": u.port}
s3 = fs.S3FileSystem(**opts)

path = f"overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/"
dataset = ds.dataset(path, filesystem=s3, format="parquet")
bbox = pc.field("bbox")
flt = (
    (pc.field("bbox", "xmin") <= EAST) & (pc.field("bbox", "xmax") >= WEST)
    & (pc.field("bbox", "ymin") <= NORTH) & (pc.field("bbox", "ymax") >= SOUTH)
    & (pc.field("subtype") == "road")
)
cols = ["id", "geometry", "class", "names", "access_restrictions", "road_surface", "sources"]
cols = [c for c in cols if c in dataset.schema.names]
table = dataset.to_table(columns=cols, filter=flt)
print(f"Overture {RELEASE}: {table.num_rows} road segments touch the bbox")


def linestring(wkb: bytes):
    order = "<" if wkb[0] == 1 else ">"
    gtype, n = struct.unpack(order + "II", wkb[1:9])
    if gtype != 2:
        return None
    flat = struct.unpack(order + "d" * (2 * n), wkb[9 : 9 + 16 * n])
    return [(flat[i + 1], flat[i]) for i in range(0, 2 * n, 2)]  # (lat, lon)


node_ids: dict = {}
elements = []
for i, row in enumerate(table.to_pylist()):
    pts = linestring(row["geometry"])
    if not pts or len(pts) < 2:
        continue
    cls = row.get("class") or "road"
    tags = {"highway": "road" if cls == "unknown" else cls}  # Overture "unknown" = OSM highway=road
    name = (row.get("names") or {}).get("primary")
    if name:
        tags["name"] = name
    for r in row.get("access_restrictions") or []:
        when = r.get("when") or {}
        only_heading = [k for k, v in when.items() if v] == ["heading"]
        if r.get("access_type") == "denied" and only_heading:
            tags["oneway"] = "yes" if when["heading"] == "backward" else "-1"
    surf = row.get("road_surface") or []
    if surf and surf[0].get("value"):
        tags["surface"] = surf[0]["value"]
    nodes = []
    for lat, lon in pts:
        key = (round(lat * 1e7), round(lon * 1e7))
        nodes.append(node_ids.setdefault(key, len(node_ids) + 1))
    elements.append({
        "type": "way", "id": i + 1, "overture_id": row["id"], "nodes": nodes,
        "geometry": [{"lat": lat, "lon": lon} for lat, lon in pts], "tags": tags,
    })

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({
    "source": f"Overture Maps {RELEASE} transportation/segment (OpenStreetMap, ODbL)",
    "elements": elements,
}))
print(f"Saved {len(elements)} ways -> {OUT}")
