"""Genera los GeoJSON de secciones censales de toda España, uno por provincia.

Fuente: cartografía de secciones censales del INE (CC BY 4.0). Desde la fase 1 de la web se usa el
seccionado de 2026, ya normalizado por el modelo espacial (tools/espacial/geometrias.py, EPSG:3035):

    python tools/build_sections_geojson.py .espacial/geom/2026.parquet elecciones/static/elecciones/data

Con el seccionado 2025 faltaban 272 secciones del recuento; con el de 2026, 124 (nuevas en 2026, sin
contorno hasta el seccionado de 2027). También admite el shapefile original del INE:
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


def desde_parquet(src):
    import pyarrow.parquet as pq
    from shapely import wkb
    from_laea = Transformer.from_crs("EPSG:3035", "EPSG:4326", always_xy=True).transform
    t = pq.read_table(src, columns=["cusec", "geom"]).to_pydict()
    by_prov = {}
    for c, g in zip(t["cusec"], t["geom"]):
        geom = wkb.loads(g).simplify(TOLERANCE_M, preserve_topology=True)
        if geom.is_empty:
            continue
        geom = json.loads(json.dumps(mapping(transform(from_laea, geom))), parse_float=lambda x: round(float(x), DECIMALS))
        by_prov.setdefault(c[:2], []).append({"type": "Feature", "properties": {"c": c}, "geometry": geom})
    return by_prov


def main(src, dst):
    if src.endswith(".parquet"):
        escribir(desde_parquet(src), dst)
        return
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
    escribir(by_prov, dst)


def escribir(by_prov, dst):
    out = os.path.join(dst, "sections")
    os.makedirs(out, exist_ok=True)
    for prov, feats in sorted(by_prov.items()):
        with open(os.path.join(out, f"{prov}.geojson"), "w", encoding="utf-8") as fh:
            json.dump({"type": "FeatureCollection", "features": feats}, fh, separators=(",", ":"))
        feats.sort(key=lambda f: f["properties"]["c"])
        print(prov, len(feats), "secciones")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
