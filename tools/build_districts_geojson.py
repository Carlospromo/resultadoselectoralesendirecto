"""Genera los GeoJSON de distritos municipales de las siete grandes ciudades.

Fuente: cartografía de secciones censales del INE (CC BY 4.0), que es la
división que usa el escrutinio (distrito censal = campo CDIS).

    curl -O https://www.ine.es/prodyser/cartografia/seccionado_2025.zip
    unzip seccionado_2025.zip -d seccionado
    pip install pyshp shapely pyproj
    python tools/build_districts_geojson.py seccionado elecciones/static/elecciones/data

Salida: districts/{prov}.geojson -> properties: code ("28079-01"), muni_code, district
"""

import glob
import json
import os
import sys

import shapefile
from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform, unary_union

# Municipios con datos por distrito en la API (manual, apartado 2)
CITIES = {"08019", "48020", "28079", "29067", "41091", "46250", "50297"}


def main(src, dst):
    path = glob.glob(os.path.join(src, "**", "*.shp"), recursive=True)[0]
    reader = shapefile.Reader(path, encoding="cp1252")
    to_wgs84 = Transformer.from_crs("EPSG:25830", "EPSG:4326", always_xy=True).transform

    groups = {}
    for sr in reader.iterShapeRecords():
        rec = sr.record.as_dict()
        if rec["CUMUN"] in CITIES:
            groups.setdefault((rec["CUMUN"], rec["CDIS"]), []).append(shape(sr.shape.__geo_interface__))

    by_prov = {}
    for (muni, dist), geoms in sorted(groups.items()):
        merged = unary_union([g.buffer(0) for g in geoms]).simplify(15)   # metros
        geom = mapping(transform(to_wgs84, merged))
        geom = json.loads(json.dumps(geom), parse_float=lambda x: round(float(x), 5))
        by_prov.setdefault(muni[:2], []).append({
            "type": "Feature",
            "properties": {"code": f"{muni}-{dist}", "muni_code": muni, "district": dist},
            "geometry": geom,
        })

    os.makedirs(os.path.join(dst, "districts"), exist_ok=True)
    for prov, feats in by_prov.items():
        with open(os.path.join(dst, "districts", f"{prov}.geojson"), "w", encoding="utf-8") as fh:
            json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"))
        print(prov, len(feats), "distritos")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
