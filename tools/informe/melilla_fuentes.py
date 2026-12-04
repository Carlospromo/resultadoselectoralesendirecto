"""Fuentes del capítulo de Melilla (uso interno). Descarga una vez y guarda en elecciones/data/melilla/.

- INE · Atlas de Distribución de Renta de los Hogares (operación 353), tablas de Melilla, años 2022-2024,
  por sección, distrito y municipio: renta, fuente de ingresos, umbrales fijos y relativos, Gini y P80/P20,
  indicadores demográficos. API JSON pública (servicios.ine.es/wstempus), la misma que usa el MCP del INE.
- INE · Censo de Población y Viviendas 2021, indicadores por sección censal (C2021_Indicadores.csv). Se
  pasa la ruta del fichero oficial descargado; se guardan solo las filas de Melilla.
- OpenStreetMap (© colaboradores de OpenStreetMap, ODbL):
  · servicios y centros (POI) con Overpass, una consulta para toda la ciudad;
  · nombre del barrio de cada sección con Nominatim (inversa sobre el centroide), una petición por segundo.

    python tools/informe/melilla_fuentes.py C2021_Indicadores.csv
"""

import csv
import json
import os
import sys
import time

import httpx

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DST = os.path.join(ROOT, "elecciones", "data", "melilla")
UA = {"User-Agent": "resultadoselectoralesendirecto/1.0 (informe electoral; uso no comercial)"}
INE = "https://servicios.ine.es/wstempus/js/ES"
# tablas del ADRH de la provincia 52 (Melilla)
TABLAS = {31295: "renta", 31296: "fuentes", 31297: "umbrales_fijos", 31300: "umbrales_relativos", 37607: "gini", 31303: "demografia"}
OVERPASS = ["https://overpass.private.coffee/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
            "https://overpass-api.de/api/interpreter"]
QUERY = """[out:json][timeout:180];
area["ISO3166-2"="ES-ML"]->.a;
(
  nwr(area.a)["amenity"];
  nwr(area.a)["healthcare"];
  nwr(area.a)["social_facility"];
  nwr(area.a)["office"~"government|ngo|association|religion"];
  nwr(area.a)["leisure"~"sports_centre|pitch|park|playground|stadium|swimming_pool"];
  nwr(area.a)["shop"];
  nwr(area.a)["craft"];
  nwr(area.a)["tourism"~"hotel|hostel|guest_house|museum"];
  nwr(area.a)["building"~"school|hospital|mosque|church|synagogue|temple|public|government|military|civic"];
  nwr(area.a)["military"];
  nwr(area.a)["landuse"="military"];
  nwr(area.a)["police"];
  nwr(area.a)["public_transport"="station"];
);
out center tags;"""


def ine_tables(client):
    out = {}
    for tid, name in TABLAS.items():
        r = client.get(f"{INE}/DATOS_TABLA/{tid}", params={"nult": 3, "tip": "AM"})
        r.raise_for_status()
        series = r.json()
        rows = []
        for s in series:
            meta = s.get("MetaData") or []
            if any(m.get("T3_Variable") == "Tipo de dato" and m.get("Nombre") not in ("Dato base", "Porcentaje") for m in meta):
                continue
            code = next(((m.get("Codigo") or "").strip() for m in meta if (m.get("Codigo") or "").strip().isdigit()), "")
            labels = [m["Nombre"] for m in meta if not (m.get("Codigo") or "").strip().isdigit() and m.get("Nombre") not in ("Dato base", "Porcentaje")]
            for o in s.get("Data") or []:
                if o.get("Valor") is not None:
                    rows.append({"code": code, "unit": s["Nombre"].split(".")[0].strip(), "ind": " / ".join(labels), "year": o["Anyo"], "value": o["Valor"]})
        out[name] = {"table": tid, "rows": rows}
        print("INE", tid, name, len(rows), "valores", flush=True)
        time.sleep(1)
    return out


def censo(src):
    rows = [r for r in csv.DictReader(open(src, encoding="utf-8-sig")) if r["cpro"] == "52"]
    with open(os.path.join(DST, "censo2021_secciones.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    print("Censo 2021", len(rows), "secciones")


def pois(client):
    for url in OVERPASS:
        try:
            r = client.post(url, data={"data": QUERY}, timeout=240)
            r.raise_for_status()
            d = r.json()
            els = [{"id": f"{e['type'][0]}{e['id']}", "lat": e.get("lat", (e.get("center") or {}).get("lat")),
                    "lon": e.get("lon", (e.get("center") or {}).get("lon")), "tags": e.get("tags", {})} for e in d["elements"]]
            els = [e for e in els if e["lat"] is not None]
            json.dump({"source": "OpenStreetMap (© colaboradores de OpenStreetMap, ODbL) vía Overpass", "server": url,
                       "date": d.get("osm3s", {}).get("timestamp_osm_base"), "elements": els},
                      open(os.path.join(DST, "poi_osm.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
            print("POI", len(els), "elementos de", url)
            return
        except (httpx.HTTPError, ValueError) as e:
            print("Overpass", url, "falló:", e)
    raise SystemExit("ningún servidor de Overpass respondió")


def lugares(client):
    """Barrios de OSM (place=neighbourhood/suburb/quarter) con su geometría."""
    q = '[out:json][timeout:120];(nwr["place"~"neighbourhood|suburb|quarter"](35.26,-2.98,35.33,-2.91););out geom tags;'
    for url in OVERPASS:
        try:
            r = client.post(url, data={"data": q}, timeout=240)
            r.raise_for_status()
            json.dump(r.json()["elements"], open(os.path.join(DST, "barrios_osm_lugares.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
            print("barrios OSM de", url)
            return
        except (httpx.HTTPError, ValueError) as e:
            print("Overpass", url, "falló:", e)


def centroid(geom):
    polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
    ring = max((p[0] for p in polys), key=len)
    a = cx = cy = 0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:]):
        f = x0 * y1 - x1 * y0
        a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f
    if not a:
        return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return cx / (3 * a), cy / (3 * a)


def barrios(client):
    path = os.path.join(DST, "barrios_osm.json")
    cache = json.load(open(path, encoding="utf-8")) if os.path.exists(path) else {}
    g = json.load(open(os.path.join(ROOT, "elecciones", "static", "elecciones", "data", "sections", "52.geojson"), encoding="utf-8"))
    for f in g["features"]:
        c = f["properties"]["c"]
        if c in cache:
            continue
        lon, lat = centroid(f["geometry"])
        r = client.get("https://nominatim.openstreetmap.org/reverse", params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 17, "addressdetails": 1})
        a = r.json().get("address", {}) if r.status_code == 200 else {}
        cache[c] = {"lat": round(lat, 6), "lon": round(lon, 6), "barrio": a.get("neighbourhood") or a.get("quarter") or a.get("suburb"),
                    "suburb": a.get("suburb"), "road": a.get("road")}
        print("barrio", c, cache[c]["barrio"], flush=True)
        time.sleep(1.1)
    json.dump(cache, open(path, "w", encoding="utf-8"), ensure_ascii=False, indent=0, sort_keys=True)


def main(censo_csv):
    os.makedirs(DST, exist_ok=True)
    with httpx.Client(timeout=120, headers=UA) as client:
        if not os.path.exists(os.path.join(DST, "adrh.json")):
            json.dump(ine_tables(client), open(os.path.join(DST, "adrh.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
        censo(censo_csv)
        if not os.path.exists(os.path.join(DST, "poi_osm.json")):
            pois(client)
        if not os.path.exists(os.path.join(DST, "barrios_osm_lugares.json")):
            lugares(client)
        barrios(client)


if __name__ == "__main__":
    main(sys.argv[1])
