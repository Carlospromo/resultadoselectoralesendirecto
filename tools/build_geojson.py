"""Genera los GeoJSON del mapa (provincias y municipios de toda España).

Fuente: paquete npm `es-atlas` (TopoJSON derivado del IGN, CC-BY 4.0).

    npm pack es-atlas && tar xzf es-atlas-*.tgz
    python tools/build_geojson.py package/es elecciones/static/elecciones/data

Salida:
    provinces.geojson                 -> properties: code (2 díg.), name
    municipalities/{prov}.geojson     -> properties: code (INE 5 díg.), prov_code, name
"""

import json
import os
import sys


def _decode_arcs(topo):
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append([round(x * sx + tx, 4), round(y * sy + ty, 4)])
        arcs.append(pts)
    return arcs


def _ring(arcs, idxs):
    pts = []
    for i in idxs:
        a = arcs[i] if i >= 0 else arcs[~i][::-1]
        pts.extend(a[1:] if pts else a)
    return pts


def _geometry(arcs, g):
    if g["type"] == "Polygon":
        return {"type": "Polygon", "coordinates": [_ring(arcs, r) for r in g["arcs"]]}
    if g["type"] == "MultiPolygon":
        return {
            "type": "MultiPolygon",
            "coordinates": [[_ring(arcs, r) for r in poly] for poly in g["arcs"]],
        }
    return None


def _features(path, obj):
    with open(path, encoding="utf-8") as fh:
        topo = json.load(fh)
    arcs = _decode_arcs(topo)
    for g in topo["objects"][obj]["geometries"]:
        geom = _geometry(arcs, g)
        # Solo las 52 provincias (se descartan Gibraltar y condominios, códigos 53/54)
        if geom and g.get("id") and "01" <= str(g["id"]).zfill(2)[:2] <= "52":
            yield str(g["id"]), g.get("properties", {}).get("name", ""), geom


def _write(path, features):
    with open(path, "w", encoding="utf-8") as fh:
        json.dump({"type": "FeatureCollection", "features": features}, fh,
                  ensure_ascii=False, separators=(",", ":"))


def main(src, dst):
    os.makedirs(os.path.join(dst, "municipalities"), exist_ok=True)
    provs = [
        {"type": "Feature", "properties": {"code": c.zfill(2), "name": n}, "geometry": g}
        for c, n, g in _features(os.path.join(src, "provinces.json"), "provinces")
    ]
    _write(os.path.join(dst, "provinces.geojson"), provs)

    by_prov = {}
    for code, name, geom in _features(os.path.join(src, "municipalities.json"), "municipalities"):
        code = code.zfill(5)
        by_prov.setdefault(code[:2], []).append({
            "type": "Feature",
            "properties": {"code": code, "prov_code": code[:2], "name": name},
            "geometry": geom,
        })
    for prov, feats in by_prov.items():
        _write(os.path.join(dst, "municipalities", f"{prov}.geojson"), feats)
    print(f"{len(provs)} provincias, {sum(map(len, by_prov.values()))} municipios "
          f"en {len(by_prov)} ficheros")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
