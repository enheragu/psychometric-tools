#!/usr/bin/env python3
"""Build data/world-map.json, the country outlines drawn by the map.

The outlines are those of Natural Earth (public domain, 1:10m scale), as published in GeoJSON by
https://github.com/datasets/geo-countries. That file weighs 14.6 MB, with far more detail than the map can show, so
mapshaper simplifies the borders to a detail of 6 km. Every country keeps at least one polygon.

It only has to be run again if the borders change. Needs Node.js, for npx.

Usage:
  python3 scripts/build_world_map.py [countries.geojson]
"""

from __future__ import annotations

import json
import pathlib
import subprocess
import sys
import tempfile
import urllib.request

SOURCE = "https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson"
MAPSHAPER = "mapshaper@0.8.26"
DETAIL_M = 6000

DATA_DIR = pathlib.Path(__file__).resolve().parent.parent / "data"


def simplify(source: pathlib.Path, output: pathlib.Path) -> None:
    subprocess.run(
        ["npx", "--yes", "--package", MAPSHAPER, "mapshaper-xl", "4gb", str(source),
         "-simplify", f"interval={DETAIL_M}", "keep-shapes",
         "-clean",
         "-o", "precision=0.01", "fix-geometry", "format=geojson", str(output)],
        check=True,
    )


def main() -> None:
    with tempfile.TemporaryDirectory() as folder:
        source = pathlib.Path(folder) / "countries.geojson"
        if len(sys.argv) > 1:
            source = pathlib.Path(sys.argv[1]).resolve()
        else:
            urllib.request.urlretrieve(SOURCE, source)
        output = pathlib.Path(folder) / "simplified.geojson"
        simplify(source, output)
        features = json.loads(output.read_text(encoding="utf-8"))["features"]

    # The properties that the map uses, under short names. "-99" means that the territory has no ISO code.
    outlines = []
    for feature in features:
        if not feature["geometry"]:
            continue
        source_properties = feature["properties"]
        properties = {"name": source_properties["name"]}
        for key, field in (("iso3", "ISO3166-1-Alpha-3"), ("iso2", "ISO3166-1-Alpha-2")):
            if source_properties[field] != "-99":
                properties[key] = source_properties[field]
        outlines.append({"type": "Feature", "properties": properties, "geometry": feature["geometry"]})

    path = DATA_DIR / "world-map.json"
    path.write_text(
        json.dumps({"type": "FeatureCollection", "features": outlines}, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"{path}: {len(outlines)} outlines, {path.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
