"""Asigna distrito y barrio a cada sección censal de las 52 capitales de provincia.

Los distritos censales (CDIS) del INE solo tienen número. Los nombres de distrito
y barrio salen de OpenStreetMap (© colaboradores de OpenStreetMap, ODbL) mediante
la geocodificación inversa de Nominatim sobre un punto interior de cada sección:

- Si OSM tiene el barrio como polígono, una sola consulta sirve para todas las
  secciones cuyo punto cae dentro (Madrid, Barcelona, Sevilla, Málaga...).
- Si solo tiene el nombre como punto, se toma el barrio que devuelve Nominatim
  para esa sección (el más próximo), así que el resultado es aproximado.

Respeta la política de uso de Nominatim: una petición cada 1,1 s, con un
User-Agent propio, y caché en disco para poder reanudar. Unas 4.000 consultas
en total (alrededor de una hora y cuarto). Se ejecuta una sola vez:

    python tools/build_barrios.py elecciones/static/elecciones/data/sections \\
        elecciones/data/barrios /tmp/nominatim-cache.json

Salida: {municipio INE}.json -> {"source": ..., "sections": {CUSEC: [distrito, barrio]}}
"""

import json
import os
import sys
import time

import httpx
from shapely.geometry import shape

# Capitales de provincia (código INE de municipio)
CAPITALS = {
    "01059": "Vitoria-Gasteiz", "02003": "Albacete", "03014": "Alicante", "04013": "Almería",
    "05019": "Ávila", "06015": "Badajoz", "07040": "Palma", "08019": "Barcelona", "09059": "Burgos",
    "10037": "Cáceres", "11012": "Cádiz", "12040": "Castellón de la Plana", "13034": "Ciudad Real",
    "14021": "Córdoba", "15030": "A Coruña", "16078": "Cuenca", "17079": "Girona", "18087": "Granada",
    "19130": "Guadalajara", "20069": "Donostia/San Sebastián", "21041": "Huelva", "22125": "Huesca",
    "23050": "Jaén", "24089": "León", "25120": "Lleida", "26089": "Logroño", "27028": "Lugo",
    "28079": "Madrid", "29067": "Málaga", "30030": "Murcia", "31201": "Pamplona", "32054": "Ourense",
    "33044": "Oviedo", "34120": "Palencia", "35016": "Las Palmas de Gran Canaria", "36038": "Pontevedra",
    "37274": "Salamanca", "38038": "Santa Cruz de Tenerife", "39075": "Santander", "40194": "Segovia",
    "41091": "Sevilla", "42173": "Soria", "43148": "Tarragona", "44216": "Teruel", "45168": "Toledo",
    "46250": "València", "47186": "Valladolid", "48020": "Bilbao", "49275": "Zamora",
    "50297": "Zaragoza", "51001": "Ceuta", "52001": "Melilla",
}

URL = "https://nominatim.openstreetmap.org/reverse"
UA = "resultadoselectoralesendirecto/1.0 (analisis electoral; uso puntual)"
BARRIO_TYPES = ("quarter", "neighbourhood", "suburb")
SOURCE = "Distritos y barrios: © colaboradores de OpenStreetMap (ODbL), vía Nominatim"


class Nominatim:
    def __init__(self, cache_path):
        self.cache_path = cache_path
        self.cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
        self.client = httpx.Client(timeout=60, headers={"User-Agent": UA})
        self.last = 0.0
        self.calls = 0

    def reverse(self, lat, lon):
        key = f"{lat:.6f},{lon:.6f}"
        if key in self.cache:
            return self.cache[key]
        for attempt in range(5):
            wait = 1.1 - (time.monotonic() - self.last)
            if wait > 0:
                time.sleep(wait)
            self.last = time.monotonic()
            try:
                r = self.client.get(URL, params={
                    "format": "jsonv2", "lat": lat, "lon": lon, "zoom": 14, "addressdetails": 1,
                    "polygon_geojson": 1, "polygon_threshold": 0.00005, "accept-language": "es"})
                r.raise_for_status()
                data = r.json()
                break
            except (httpx.HTTPError, ValueError):
                time.sleep(5 * (attempt + 1))
        else:
            return None
        self.calls += 1
        keep = {k: data.get(k) for k in ("osm_type", "osm_id", "addresstype", "name", "address")}
        geo = data.get("geojson") or {}
        if geo.get("type") in ("Polygon", "MultiPolygon") and data.get("addresstype") in BARRIO_TYPES:
            keep["geojson"] = geo
        self.cache[key] = keep
        if self.calls % 25 == 0:
            self.save()
        return keep

    def save(self):
        with open(self.cache_path, "w", encoding="utf-8") as fh:
            json.dump(self.cache, fh, ensure_ascii=False)


def names(res):
    """(distrito, barrio) a partir de una respuesta de Nominatim."""
    a = res.get("address") or {}
    kind = res.get("addresstype")
    barrio = res.get("name") if kind in BARRIO_TYPES else None
    barrio = barrio or a.get("quarter") or a.get("neighbourhood") or a.get("suburb")
    distrito = a.get("city_district") or a.get("borough")
    if not distrito and barrio and barrio != a.get("suburb"):
        distrito = a.get("suburb")
    return distrito, barrio


MIN_NAMES, MIN_COVER, MAX_DISTRICTS = 4, 0.6, 25


def clean(out, city):
    """Quita asignaciones poco fiables para no ofrecer filtros engañosos.

    - Un «barrio» con el nombre de la ciudad o que empieza por «Distrito» no es un barrio.
    - Si los distritos son demasiados (OSM etiqueta barrios como suburb) o los nombres
      cubren menos del 60 % de las secciones o son menos de 4, se descarta ese nivel
      en la ciudad.
    """
    for v in out.values():
        if v[1] and (v[1] == city or v[1].split("/")[0] == city.split("/")[0] or v[1].lower().startswith("distrito")):
            if not v[0] and v[1].lower().startswith("distrito"):
                v[0] = v[1]
            v[1] = None
    n = len(out) or 1
    for level in (0, 1):
        names = [v[level] for v in out.values() if v[level]]
        distinct = len(set(names))
        if distinct < MIN_NAMES or len(names) / n < MIN_COVER or (level == 0 and distinct > MAX_DISTRICTS):
            for v in out.values():
                v[level] = None
    return out


def main(sections_dir, dst, cache_path):
    os.makedirs(dst, exist_ok=True)
    nom = Nominatim(cache_path)
    geo = {}
    for muni, city in sorted(CAPITALS.items()):
        prov = muni[:2]
        if prov not in geo:
            with open(os.path.join(sections_dir, f"{prov}.geojson"), encoding="utf-8") as fh:
                geo = {prov: json.load(fh)}
        points = {f["properties"]["c"]: shape(f["geometry"]).representative_point()
                  for f in geo[prov]["features"] if f["properties"]["c"][:5] == muni}
        polygons = []          # (shape, distrito, barrio)
        out = {}
        for cusec, pt in sorted(points.items()):
            hit = next((p for p in polygons if p[0].contains(pt)), None)
            if hit:
                out[cusec] = [hit[1], hit[2]]
                continue
            res = nom.reverse(round(pt.y, 6), round(pt.x, 6))
            if not res:
                continue
            distrito, barrio = names(res)
            if res.get("geojson"):
                polygons.append((shape(res["geojson"]).buffer(0), distrito, barrio))
            out[cusec] = [distrito, barrio]
        nom.save()
        clean(out, city)
        if not any(v[0] or v[1] for v in out.values()):
            path = os.path.join(dst, f"{muni}.json")
            if os.path.exists(path):
                os.remove(path)
            print(f"{city}: sin distritos ni barrios fiables en OpenStreetMap", flush=True)
            continue
        with open(os.path.join(dst, f"{muni}.json"), "w", encoding="utf-8") as fh:
            json.dump({"source": SOURCE, "sections": out}, fh, ensure_ascii=False, separators=(",", ":"))
        nb = len({v[1] for v in out.values() if v[1]})
        nd = len({v[0] for v in out.values() if v[0]})
        print(f"{city}: {len(out)}/{len(points)} secciones · {nd} distritos · {nb} barrios · "
              f"{len(polygons)} polígonos · {nom.calls} consultas", flush=True)


if __name__ == "__main__":
    main(*sys.argv[1:4])
