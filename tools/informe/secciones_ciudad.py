"""Resultados de 2026 por sección censal de un municipio, con su geometría.

Agrega el fichero oficial de mesas (/mesas/getEscrutinio/2/{prov}.csv, publicado
al terminar la jornada) por sección censal y le añade el contorno de cada
sección a partir de la cartografía de secciones del INE.

    ELECTORAL_API_USER=… ELECTORAL_API_PASSWORD=… \\
        python tools/informe/secciones_ciudad.py 28 079 carpeta_seccionado_INE madrid-secciones.json
"""

import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from elecciones import api_client as api  # noqa: E402
from elecciones.parties import Catalog  # noqa: E402


def _i(v):
    try:
        return int(v.strip() or 0)
    except ValueError:
        return 0


def sections(prov, muni):
    """Suma por sección (distrito + sección) las mesas del municipio."""
    raw = api._get(f"/mesas/getEscrutinio/{config_code()}/{prov}.csv")
    catalog = Catalog(api.get_candidaturas())
    out = {}
    for line in raw.splitlines():
        f = line.split(";")
        if len(f) < 24 or f[4].strip() != muni:
            continue
        dist, sec = f[5].strip(), f[6].strip()
        key = prov + muni + dist + sec            # = CUSEC del INE
        s = out.setdefault(key, {"district": dist, "section": sec, "mesas": 0, "census": 0,
                                 "total_voters": 0, "blancos": 0, "nulos": 0, "parties": {}})
        s["mesas"] += 1
        s["census"] += _i(f[12])
        s["total_voters"] += _i(f[15])
        s["blancos"] += _i(f[19])
        s["nulos"] += _i(f[21])
        for i in range(23, len(f) - 3, 4):
            code = f[i].strip()
            if not code or code == "0000":
                continue
            info = catalog.resolve(code, f[i + 1].strip())
            p = s["parties"].setdefault(info["key"], {"siglas": f[i + 1].strip(), "votes": 0})
            p["votes"] += _i(f[i + 2])
    for s in out.values():                         # % sobre voto válido, en centésimas
        valid = s["total_voters"] - s["nulos"]
        for p in s["parties"].values():
            p["pct"] = round(p["votes"] / valid * 10000) if valid else 0
    return out


def config_code():
    import config
    return config.ELECTION_CODE


def geometry(src, prov, muni, wanted):
    import shapefile
    from pyproj import Transformer
    from shapely.geometry import mapping, shape
    from shapely.ops import transform
    path = glob.glob(os.path.join(src, "**", "*.shp"), recursive=True)[0]
    reader = shapefile.Reader(path, encoding="cp1252")
    to_wgs84 = Transformer.from_crs("EPSG:25830", "EPSG:4326", always_xy=True).transform
    feats = {}
    for sr in reader.iterShapeRecords():
        rec = sr.record.as_dict()
        if rec["CUMUN"] != prov + muni:
            continue
        g = transform(to_wgs84, shape(sr.shape.__geo_interface__).buffer(0).simplify(4))
        feats[rec["CUSEC"]] = json.loads(json.dumps(mapping(g)), parse_float=lambda x: round(float(x), 5))
    missing = sorted(set(wanted) - set(feats))
    return feats, missing


def main(prov, muni, ine_dir, dst):
    secs = sections(prov, muni)
    geoms, missing = geometry(ine_dir, prov, muni, secs)
    for key, s in secs.items():
        s["geometry"] = geoms.get(key)
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump({"prov": prov, "muni": muni, "sections": secs}, fh, ensure_ascii=False)
    print(f"{len(secs)} secciones · sin geometría en el INE: {len(missing)} {missing[:10]}")


if __name__ == "__main__":
    main(*sys.argv[1:5])
