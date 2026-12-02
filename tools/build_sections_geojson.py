"""Genera los GeoJSON de secciones censales de toda España, uno por provincia.

Fuente: cartografía de secciones censales del INE (seccionado 2025, CC BY 4.0).
La sección censal (CUSEC = provincia + municipio + distrito + sección) es la
unidad a la que se agregan las mesas del fichero /mesas/getEscrutinio/2/{prov}.csv.

    curl -O https://www.ine.es/prodyser/cartografia/seccionado_2025.zip
    unzip seccionado_2025.zip -d seccionado
    pip install pyshp shapely pyproj
    python tools/build_sections_geojson.py seccionado elecciones/static/elecciones/data

Salida: sections/{prov}.geojson -> properties: c (CUSEC, 10 cifras)
"""

import glob
import json
import os
import sys

import shapefile
from pyproj import Transformer
from shapely.geometry import mapping, shape
from shapely.ops import transform

TOLERANCE_M = 12      # simplificación en metros: suficiente a escala de barrio
DECIMALS = 5          # ~1 m de precisión en las coordenadas


def main(src, dst):
    path = glob.glob(os.path.join(src, "**", "*.shp"), recursive=True)[0]
    reader = shapefile.Reader(path, encoding="cp1252")
    to_wgs84 = Transformer.from_crs("EPSG:25830", "EPSG:4326", always_xy=True).transform
    by_prov = {}
    for sr in reader.iterShapeRecords():
        rec = sr.record.as_dict()
        geom = shape(sr.shape.__geo_interface__).buffer(0).simplify(TOLERANCE_M, preserve_topology=True)
        if geom.is_empty:
            continue
        geom = json.loads(json.dumps(mapping(transform(to_wgs84, geom))),
                          parse_float=lambda x: round(float(x), DECIMALS))
        by_prov.setdefault(rec["CUSEC"][:2], []).append(
            {"type": "Feature", "properties": {"c": rec["CUSEC"]}, "geometry": geom})
    out = os.path.join(dst, "sections")
    os.makedirs(out, exist_ok=True)
    for prov, feats in sorted(by_prov.items()):
        with open(os.path.join(out, f"{prov}.geojson"), "w", encoding="utf-8") as fh:
            json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"))
        print(prov, len(feats), "secciones")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
