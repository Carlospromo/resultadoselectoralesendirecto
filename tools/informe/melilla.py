"""Melilla, mesa a mesa: 2026 frente a julio de 2023 (uso interno).

Une, para las 87 mesas y 44 secciones de Melilla:
- el recuento de 2026 por mesa (API: getEscrutinio y getAvances) y el de julio de 2023 (Infoelectoral),
  con el detalle de candidaturas de 2023 (Coalición por Melilla, Sumar...);
- los avances de participación de las 14:00 y las 18:00 y el «voto tardío» (votantes contados al cierre que
  no estaban a las 18:00: voto de las dos últimas horas más voto por correo, que se introduce al final);
- el ADRH del INE 2022-2024 completo (renta, fuentes de ingresos, umbrales de pobreza, Gini, demografía) por
  sección y distrito, y los indicadores del Censo 2021 por sección;
- el barrio de OpenStreetMap y los servicios y centros de cada sección por categorías;
- la matriz de transferencias 2023 → 2026 de la provincia.
Las secciones 08-001 y 08-002 cambiaron de límites entre 2023 y 2026 (una pierde un 21 % de censo y la otra
gana un 62 %, con la suma estable), así que se comparan juntas como «08-001+002».

    python tools/informe/melilla.py carpeta_mesas_2026 secciones.json transferencias.json salida.json salida.xlsx
"""

import csv
import json
import math
import re
import os
import statistics as st
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
from elecciones import infoelectoral, ine, mesas  # noqa: E402
from elecciones.parties import group_of  # noqa: E402

DATA = os.path.join(ROOT, "elecciones", "data")
MEL = os.path.join(DATA, "melilla")
MERGE = {"5200108001": "5200108001+002", "5200108002": "5200108001+002"}
PARTIES = ["PSOE", "PP", "VOX", "SALF", "SUMAR", "CPM", "OTROS"]

ADRH_KEYS = {
    "Renta neta media por persona": "renta_persona", "Renta neta media por hogar": "renta_hogar",
    "Mediana de la renta por unidad de consumo": "renta_mediana_uc", "Renta bruta media por persona": "renta_bruta_persona",
    "Fuente de ingreso: salario": "f_salario", "Fuente de ingreso: pensiones": "f_pensiones",
    "Fuente de ingreso: prestaciones por desempleo": "f_desempleo", "Fuente de ingreso: otras prestaciones": "f_otras_prest",
    "Fuente de ingreso: otros ingresos": "f_otros",
    "Total / Población con ingresos por unidad de consumo por debajo de 5.000 Euros": "bajo_5000",
    "Total / Población con ingresos por unidad de consumo por debajo de 7.500 Euros": "bajo_7500",
    "Total / Población con ingresos por unidad de consumo por debajo de 10.000 Euros": "bajo_10000",
    "Total / Población con ingresos por unidad de consumo por debajo 40% de la mediana": "bajo_40med",
    "Total / Población con ingresos por unidad de consumo por debajo 60% de la mediana": "bajo_60med",
    "Total / Población con ingresos por unidad de consumo por encima 200% de la mediana": "sobre_200med",
    "Índice de Gini": "gini", "Distribución de la renta P80/P20": "p80p20",
    "Edad media de la población": "edad_media", "Porcentaje de población menor de 18 años": "menores18",
    "Porcentaje de población de 65 y más años": "mayores65", "Tamaño medio del hogar": "tam_hogar",
    "Porcentaje de hogares unipersonales": "unipersonales", "Población": "poblacion",
    "Porcentaje de población española": "espanola",
}
# etiqueta, fuente, sentido (1: más es «más vulnerable»; para ordenar), formato
VARS = {
    "renta_persona": ("Renta neta media por persona (€)", "ADRH 2024", "€"),
    "renta_mediana_uc": ("Mediana de renta por unidad de consumo (€)", "ADRH 2024", "€"),
    "f_salario": ("% de la renta que procede de salarios", "ADRH 2024", "%"),
    "f_pensiones": ("% de la renta que procede de pensiones", "ADRH 2024", "%"),
    "f_desempleo": ("% de la renta de prestaciones por desempleo", "ADRH 2024", "%"),
    "f_otras_prest": ("% de la renta de otras prestaciones", "ADRH 2024", "%"),
    "bajo_5000": ("% con menos de 5.000 € por unidad de consumo", "ADRH 2024", "%"),
    "bajo_60med": ("% bajo el 60 % de la mediana (riesgo de pobreza)", "ADRH 2024", "%"),
    "sobre_200med": ("% por encima del 200 % de la mediana", "ADRH 2024", "%"),
    "gini": ("Índice de Gini", "ADRH 2024", "n"),
    "p80p20": ("Ratio P80/P20", "ADRH 2024", "n"),
    "edad_media": ("Edad media", "ADRH 2024", "n"),
    "menores18": ("% menores de 18 años", "ADRH 2024", "%"),
    "mayores65": ("% de 65 años y más", "ADRH 2024", "%"),
    "tam_hogar": ("Tamaño medio del hogar", "ADRH 2024", "n"),
    "unipersonales": ("% hogares unipersonales", "ADRH 2024", "%"),
    "espanola": ("% población de nacionalidad española", "ADRH 2024", "%"),
    "d_poblacion": ("Variación de población 2022-2024 (%)", "ADRH", "%"),
    "c21_nacidos_ext": ("% nacidos en el extranjero", "Censo 2021", "%"),
    "c21_extranjeros": ("% de nacionalidad extranjera", "Censo 2021", "%"),
    "c21_est_sup": ("% con estudios superiores (16+)", "Censo 2021", "%"),
    "c21_cursando_univ": ("% cursando estudios universitarios (16+)", "Censo 2021", "%"),
    "c21_paro": ("Tasa de paro", "Censo 2021", "%"),
    "c21_empleo": ("Tasa de empleo (16+)", "Censo 2021", "%"),
    "c21_actividad": ("Tasa de actividad (16+)", "Censo 2021", "%"),
    "c21_otra_inact": ("% en otra situación de inactividad (16+)", "Censo 2021", "%"),
    "c21_pens_invalidez": ("% pensionistas por invalidez (16+)", "Censo 2021", "%"),
    "c21_estudiantes": ("% estudiantes (16+)", "Censo 2021", "%"),
    "c21_casados": ("% casados", "Censo 2021", "%"),
    "c21_alquiler": ("% viviendas principales en alquiler", "Censo 2021", "%"),
    "c21_no_principales": ("% viviendas no principales", "Censo 2021", "%"),
    "c21_hogares5": ("% hogares de 5 o más personas", "Censo 2021", "%"),
    "censo_adultos_esp": ("Censo electoral / adultos españoles estimados", "INE e Interior", "n"),
    "d_censo": ("Variación del censo electoral 2023-2026 (%)", "Interior", "%"),
}
POI_CATS = [
    ("educacion", "Educación"), ("sanidad", "Sanidad y farmacias"), ("social", "Servicios sociales y acogida"),
    ("culto_musulman", "Mezquitas"), ("culto_otros", "Iglesias y sinagogas"),
    ("admin", "Administración y defensa"), ("deporte", "Deporte, parques y ocio"),
    ("cultura", "Cultura y turismo"), ("comercio", "Comercio"), ("hosteleria", "Hostelería"),
]


def poi_cat(t):
    a, b = t.get("amenity"), t.get("building")
    if a in ("school", "college", "university", "kindergarten", "childcare", "language_school", "library") or b == "school":
        return "educacion"
    if a in ("hospital", "clinic", "doctors", "dentist", "pharmacy") or "healthcare" in t or b == "hospital" or t.get("social_facility") == "ambulatory_care":
        return "sanidad"
    if a in ("social_facility", "refugee_site", "community_centre", "social_centre") or "social_facility" in t or t.get("office") in ("ngo", "association"):
        return "social"
    if a == "place_of_worship" or b in ("mosque", "church", "synagogue", "temple"):
        return "culto_musulman" if t.get("religion") == "muslim" or b == "mosque" else "culto_otros"
    if a in ("townhall", "police", "fire_station", "courthouse", "prison", "post_office", "archive") or t.get("office") == "government" \
            or b in ("public", "government", "military", "civic") or "military" in t or t.get("landuse") == "military" or "police" in t:
        return "admin"
    if t.get("leisure") in ("sports_centre", "pitch", "park", "playground", "stadium", "dog_park") or \
            (t.get("leisure") == "swimming_pool" and t.get("access") in ("yes", "public")):
        return "deporte"
    if a in ("theatre", "cinema", "arts_centre") or t.get("tourism") in ("museum", "attraction", "hotel", "hostel", "guest_house"):
        return "cultura"
    if "shop" in t or "craft" in t or a in ("marketplace", "bank", "fuel"):
        return "comercio"
    if a in ("restaurant", "cafe", "bar", "pub", "fast_food", "biergarten", "nightclub"):
        return "hosteleria"
    return None


def corr(x, y):
    p = [(a, b) for a, b in zip(x, y) if a is not None and b is not None]
    if len(p) < 6:
        return None
    mx, my = st.mean(a for a, _ in p), st.mean(b for _, b in p)
    sx = math.sqrt(sum((a - mx) ** 2 for a, _ in p)); sy = math.sqrt(sum((b - my) ** 2 for _, b in p))
    return sum((a - mx) * (b - my) for a, b in p) / (sx * sy) if sx and sy else None


def rank(v):
    o = sorted(range(len(v)), key=lambda i: v[i]); r = [0] * len(v)
    for k, i in enumerate(o):
        r[i] = k
    return r


def spearman(x, y):
    p = [(a, b) for a, b in zip(x, y) if a is not None and b is not None]
    if len(p) < 6:
        return None
    return corr(rank([a for a, _ in p]), rank([b for _, b in p]))


def resid(y, X):
    """Residuos de y sobre X (lista de columnas) por mínimos cuadrados (con constante)."""
    import numpy as np
    A = np.column_stack([np.ones(len(y))] + [np.array(c, float) for c in X])
    b, *_ = np.linalg.lstsq(A, np.array(y, float), rcond=None)
    return list(np.array(y, float) - A @ b)


def perm_p(x, y, n=5000, seed=29):
    """Valor p bilateral por permutación de la correlación de Pearson (sin supuestos de normalidad)."""
    import random
    r0 = abs(corr(x, y) or 0)
    rnd, yy, hits = random.Random(seed), list(y), 0
    for _ in range(n):
        rnd.shuffle(yy)
        if abs(corr(x, yy) or 0) >= r0 - 1e-12:
            hits += 1
    return (hits + 1) / (n + 1)


def part_psoe(out_m, D):
    """¿Sube más el PSOE en las mesas donde más sube la participación? Nivel, cambio, control por la
    abstención de 2023, comparación entre mesas de una misma sección y contexto nacional."""
    P = [m for m in out_m if "p" in m]
    dpart, dpsoe = [m["d_part"] for m in P], [m["d_psoe"] for m in P]
    abst = [100 - m["p"]["part"] for m in P]
    dv = [m["v"] - m["p"]["v"] for m in P]
    dvp = {k: [m["g"].get(k, 0) - m["p"]["g"].get(k, 0) for m in P] for k in ("PSOE", "PP", "VOX")}

    def slope(x, y):
        mx, my = st.mean(x), st.mean(y)
        return sum((a - mx) * (b - my) for a, b in zip(x, y)) / sum((a - mx) ** 2 for a in x)

    b = slope(dpart, dpsoe)
    a = st.mean(dpsoe) - b * st.mean(dpart)
    res = [y - (a + b * x) for x, y in zip(dpart, dpsoe)]
    med = st.median(res)
    mad = st.median(abs(e - med) for e in res) * 1.4826
    out = {
        "n": len(out_m), "n_cmp": len(P),
        "level26": {"r": corr([m["part"] for m in out_m], [m["sh"]["PSOE"] for m in out_m]),
                    "rs": spearman([m["part"] for m in out_m], [m["sh"]["PSOE"] for m in out_m])},
        "level23": {"r": corr([m["p"]["part"] for m in P], [m["p"]["sh"]["PSOE"] for m in P])},
        "change": {"r": corr(dpart, dpsoe), "rs": spearman(dpart, dpsoe), "p": perm_p(dpart, dpsoe), "slope": b, "a": a},
        "votes": {"r": corr(dv, dvp["PSOE"]), **{k: slope(dv, v) for k, v in dvp.items()}},
        "abst": {"r_dpart": corr(abst, dpart), "r_dpsoe": corr(abst, dpsoe),
                 "partial": corr(resid(dpart, [abst]), resid(dpsoe, [abst])),
                 "partial_p": perm_p(resid(dpart, [abst]), resid(dpsoe, [abst]))},
    }
    # entre mesas de una misma sección (se reparten por apellidos): se resta la media de la sección
    sec = {}
    for m in P:
        sec.setdefault(m["cusec"], []).append(m)
    multi = [v for v in sec.values() if len(v) > 1]

    def within(key, ms):
        return [m[key] - st.mean(x[key] for x in g) for g in ms for m in g]

    wx, wy = within("d_part", multi), within("d_psoe", multi)
    wa = [(100 - m["p"]["part"]) - st.mean(100 - x["p"]["part"] for x in g) for g in multi for m in g]
    no508 = [g for g in multi if g[0]["cusec"] != "5200105008"]
    out["intra"] = {"n": len(wx), "secs": len(multi), "r": corr(wx, wy), "rs": spearman(wx, wy), "p": perm_p(wx, wy),
                    "partial": corr(resid(wx, [wa]), resid(wy, [wa])), "partial_p": perm_p(resid(wx, [wa]), resid(wy, [wa])),
                    "r_abst_dpsoe": corr(wa, wy), "r_sin_05008": corr(within("d_part", no508), within("d_psoe", no508))}
    # mesas que se apartan de la recta (desviación robusta)
    out["outliers"] = sorted(({"id": m["id"], "dist": m["dist"], "sec": m["sec"], "mesa": m["mesa"], "d_part": m["d_part"],
                               "d_psoe": m["d_psoe"], "exp": a + b * m["d_part"], "res": e, "z": (e - med) / mad,
                               "part": m["part"], "psoe": m["sh"]["PSOE"], "abst23": 100 - m["p"]["part"]}
                              for m, e in zip(P, res) if abs((e - med) / mad) >= 2), key=lambda o: -abs(o["z"]))
    out["mad"] = mad
    # tercios de mesas por subida de la participación: adónde van los votantes de más
    order = sorted(P, key=lambda m: m["d_part"])
    k = len(order)
    terc = []
    for i, grp in enumerate((order[:k // 3], order[k // 3:2 * k // 3], order[2 * k // 3:])):
        c26, v26 = sum(m["c"] for m in grp), sum(m["v"] for m in grp)
        c23, v23 = sum(m["p"]["c"] for m in grp), sum(m["p"]["v"] for m in grp)
        val26, val23 = sum(m["v"] - m["n"] for m in grp), sum(m["p"]["v"] - m["p"]["n"] for m in grp)
        g26 = {x: sum(m["g"].get(x, 0) for m in grp) for x in ("PSOE", "PP", "VOX")}
        g23 = {x: sum(m["p"]["g"].get(x, 0) for m in grp) for x in ("PSOE", "PP", "VOX")}
        terc.append({"t": i + 1, "n": len(grp), "lo": grp[0]["d_part"], "hi": grp[-1]["d_part"],
                     "part23": v23 / c23 * 100, "part26": v26 / c26 * 100, "dv": v26 - v23,
                     "psoe23": g23["PSOE"] / val23 * 100, "psoe26": g26["PSOE"] / val26 * 100,
                     "d": {x: g26[x] - g23[x] for x in g26},
                     "dists": sorted({m["dist"] for m in grp})})
    out["tercios"] = terc
    hi = [m for m in out_m if m["sh"]["PSOE"] >= 85]
    city = sum(m["v"] for m in out_m) / sum(m["c"] for m in out_m) * 100
    top_part = sorted(out_m, key=lambda m: -m["part"])[:10]
    out["psoe85"] = {"n": len(hi), "part_min": min(m["part"] for m in hi), "part_max": max(m["part"] for m in hi),
                     "city": city, "dists": sorted({m["dist"] for m in hi}),
                     "top10_part": {"min": top_part[-1]["part"], "psoe_max": max(m["sh"]["PSOE"] for m in top_part),
                                    "psoe_mean": st.mean(m["sh"]["PSOE"] for m in top_part)}}
    # contexto: la misma relación por sección en cada circunscripción
    byp = {}
    for x in D["sections"]:
        p = x.get("p")
        if not p or p["v"] - p["n"] <= 0 or x["v"] - x["n"] <= 0:
            continue
        r = byp.setdefault(x["prov"], [[], []])
        r[0].append(x["v"] / x["c"] * 100 - p["v"] / p["c"] * 100)
        r[1].append(x["g"].get("PSOE", 0) / (x["v"] - x["n"]) * 100 - p["g"].get("PSOE", 0) / (p["v"] - p["n"]) * 100)
    rp = sorted(((corr(*v), k) for k, v in byp.items() if corr(*v) is not None), reverse=True)
    allx = [a for v in byp.values() for a in v[0]]
    ally = [a for v in byp.values() for a in v[1]]
    out["context"] = {"rank": [[D["meta"]["provinces"][k], r] for r, k in rp], "es": corr(allx, ally), "n_es": len(allx)}
    return out


def rz(v, ref):
    """z robusto respecto a una referencia (mediana y MAD)."""
    med = st.median(ref); mad = st.median([abs(x - med) for x in ref]) * 1.4826 or 1.0
    return (v - med) / mad


def share(g, k, val):
    return g.get(k, 0) / val * 100 if val else None


def main(mesas_dir, secciones, transfer, dst, xlsx):
    # ── 2026 por mesa ──
    esc = mesas.parse_escrutinio(open(os.path.join(mesas_dir, "getEscrutinio_52.csv"), encoding="utf-8").read())
    av = mesas.parse_avances(open(os.path.join(mesas_dir, "getAvances_52.csv"), encoding="utf-8").read())
    # ── 2023 por mesa con candidaturas detalladas ──
    cands, m23, v23 = infoelectoral.read_zip(os.path.join(DATA, "raw", "02202307_MESA.zip"))
    p23 = ine.mesas_2023("52")["mesas"]

    def g23(k):
        g = {}
        for code, v in v23.get(k, {}).items():
            s = cands[code]["siglas"]
            grp = "CPM" if s == "CpM" else group_of(s)
            g[grp] = g.get(grp, 0) + v
        return g

    prev = {}
    for k, m in m23.items():
        if k[0] != "52":
            continue
        cusec = "".join(k[:4])
        prev[(cusec, k[4])] = {"c": m["census"], "v": m["voters"], "n": m["null"], "b": m["blank"], "a": m["avances"], "g": g23(k)}
    cand23 = {}
    for (cusec, l), r in prev.items():
        for k, v in r["g"].items():
            cand23[k] = cand23.get(k, 0) + v

    out_m = []
    for m in esc:
        cusec = m["prov"] + m["muni"] + m["district"] + m["section"]
        g, sig = {}, {}
        for p in m["parties"]:
            grp = group_of(p["siglas"])
            g[grp] = g.get(grp, 0) + p["votes"]
            sig[p["siglas"]] = sig.get(p["siglas"], 0) + p["votes"]
        a = av.get((m["muni"], m["district"], m["section"], m["mesa"]))
        a14 = a18 = None
        if a and a["avances"][0]:
            a14 = a["avances"][0]["pct"] / 100
        if a and a["avances"][1]:
            a18 = a["avances"][1]["pct"] / 100
        val = m["voters"] - m["null"]
        bad_av = a18 is not None and a18 > m["voters"] / m["census"] * 100 + 0.5   # avance de las 18:00 mayor que el cierre: dato de avance erróneo
        a18_raw = a18
        if bad_av:
            a18 = None
        rec = {"bad_av": a18_raw if bad_av else None, "id": cusec[5:] + "-" + m["mesa"], "cusec": cusec, "dist": m["district"], "sec": m["section"], "mesa": m["mesa"],
               "c": m["census"], "v": m["voters"], "n": m["null"], "b": m["blank"], "g": g, "sig": sig,
               "part": m["voters"] / m["census"] * 100, "a14": a14, "a18": a18,
               "late": (m["voters"] - m["census"] * a18 / 100) / m["voters"] * 100 if a18 is not None and m["voters"] else None,
               "sh": {k: share(g, k, val) for k in PARTIES}}
        p = prev.get((cusec, m["mesa"]))
        if p and 0.85 <= m["census"] / p["c"] <= 1.20:
            pv = p["v"] - p["n"]
            rec["p"] = {"c": p["c"], "v": p["v"], "n": p["n"], "b": p["b"], "g": p["g"], "part": p["v"] / p["c"] * 100,
                        "a14": p["a"][0] / p["c"] * 100, "a18": p["a"][1] / p["c"] * 100,
                        "late": (p["v"] - p["a"][1]) / p["v"] * 100 if p["v"] else None,
                        "sh": {k: share(p["g"], k, pv) for k in PARTIES}}
        out_m.append(rec)

    # ── secciones (con 08-001 y 08-002 unidas para comparar) ──
    D = json.load(open(secciones, encoding="utf-8"))
    secs = {s["id"]: s for s in D["sections"] if s["prov"] == "52"}
    adrh = json.load(open(os.path.join(MEL, "adrh.json"), encoding="utf-8"))
    ind = {}   # code -> year -> key -> value
    for tab in adrh.values():
        for r in tab["rows"]:
            k = ADRH_KEYS.get(r["ind"])
            if k:
                ind.setdefault(r["code"], {}).setdefault(r["year"], {})[k] = r["value"]
    c21 = {"52001" + r["dist"] + r["secc"]: r for r in csv.DictReader(open(os.path.join(MEL, "censo2021_secciones.csv"), encoding="utf-8"))}
    osm_b = json.load(open(os.path.join(MEL, "barrios_osm.json"), encoding="utf-8"))
    lugares = json.load(open(os.path.join(MEL, "barrios_osm_lugares.json"), encoding="utf-8"))
    poi = json.load(open(os.path.join(MEL, "poi_osm.json"), encoding="utf-8"))
    geo = json.load(open(os.path.join(ROOT, "elecciones", "static", "elecciones", "data", "sections", "52.geojson"), encoding="utf-8"))
    from shapely.geometry import Point, shape
    from shapely.ops import unary_union
    polys = {f["properties"]["c"]: shape(f["geometry"]) for f in geo["features"]}
    melilla = unary_union(list(polys.values()))
    # barrio: el polígono de barrio de OSM que más superficie comparte con la sección (al menos un 25 %) o, si no
    # hay, el punto de barrio de OSM que cae dentro de la sección. Si no hay ninguno, se deja sin nombre y se da
    # como referencia la calle del centroide (Nominatim).
    bpolys, bpts = [], []
    for e in lugares:
        nm = e.get("tags", {}).get("name")
        if not nm:
            continue
        if e["type"] == "way" and e.get("geometry") and len(e["geometry"]) > 3:
            sh_ = shape({"type": "Polygon", "coordinates": [[(p["lon"], p["lat"]) for p in e["geometry"]]]}).buffer(0)
            if sh_.intersects(melilla):
                bpolys.append((nm, sh_))
        elif e["type"] == "relation" and e.get("members"):
            rings = [[(p["lon"], p["lat"]) for p in mb["geometry"]] for mb in e["members"] if mb.get("role") == "outer" and mb.get("geometry")]
            if rings:
                sh_ = unary_union([shape({"type": "Polygon", "coordinates": [r]}).buffer(0) for r in rings if len(r) > 3])
                if sh_.intersects(melilla):
                    bpolys.append((nm, sh_))
        elif e["type"] == "node" and melilla.buffer(0.002).contains(Point(e["lon"], e["lat"])):
            bpts.append((nm, Point(e["lon"], e["lat"])))
    barrio = {}
    for c, pg in polys.items():
        best = max(((nm, pg.intersection(b).area / pg.area) for nm, b in bpolys), key=lambda x: x[1], default=(None, 0))
        if best[1] >= 0.25:
            barrio[c] = best[0]
            continue
        inside = [nm for nm, p in bpts if pg.contains(p)]
        barrio[c] = inside[0] if inside else None
    # POI por sección
    poi_sec, notable = {}, []
    for e in poi["elements"]:
        cat = poi_cat(e["tags"])
        if not cat:
            continue
        pt = Point(e["lon"], e["lat"])
        c = next((k for k, pg in polys.items() if pg.contains(pt)), None)
        if not c:
            c = min(polys, key=lambda k: polys[k].distance(pt)) if melilla.buffer(0.001).contains(pt) else None
        if not c:
            continue
        poi_sec.setdefault(c, {}).setdefault(cat, 0)
        poi_sec[c][cat] += 1
        t = e["tags"]
        if t.get("amenity") in ("hospital", "refugee_site", "prison", "university", "townhall", "courthouse", "social_facility") or \
                t.get("landuse") == "military" or t.get("military") == "barracks" or t.get("building") == "hospital" or \
                (t.get("amenity") == "place_of_worship" and t.get("name")):
            notable.append({"sec": c, "cat": cat, "name": t.get("name") or t.get("amenity") or t.get("landuse"), "type": t.get("amenity") or t.get("military") or t.get("landuse") or t.get("building"),
                            "religion": t.get("religion")})

    units = {}
    for c, s in secs.items():
        u = units.setdefault(MERGE.get(c, c), {"id": MERGE.get(c, c), "ids": [], "c": 0, "v": 0, "n": 0, "b": 0, "g": {}, "pc": 0, "pv": 0, "pn": 0, "pb": 0, "pg": {}})
        u["ids"].append(c)
        for f in ("c", "v", "n", "b"):
            u[f] += s[f]
        for k, v in s["g"].items():
            u["g"][k] = u["g"].get(k, 0) + v
    for (cusec, l), p in prev.items():
        u = units.get(MERGE.get(cusec, cusec))
        if not u:
            continue
        for f in ("c", "v", "n", "b"):
            u["p" + f] += p[f]
        for k, v in p["g"].items():
            u["pg"][k] = u["pg"].get(k, 0) + v

    def vals(code, year):
        return (ind.get(code) or {}).get(year) or {}

    def wavg(codes, fn, wkey="poblacion"):
        num = den = 0
        for c in codes:
            v = fn(c)
            w = vals(c, 2024).get(wkey) or 1
            if v is not None:
                num += v * w; den += w
        return num / den if den else None

    def c21v(c, f, den=None):
        r = c21.get(c)
        if not r:
            return None
        x = float(r[f])
        if den:
            d = float(r[den])
            return x / d * 100 if d else None
        return x * 100

    rows = []
    for u in units.values():
        val, pval = u["v"] - u["n"], u["pv"] - u["pn"]
        ids = u["ids"]
        r = {"id": u["id"], "dist": u["id"][5:7], "sec": u["id"][7:], "label": u["id"][5:7] + "-" + u["id"][7:].replace("+", "+"),
             "barrio": " / ".join(sorted({barrio.get(c) for c in ids if barrio.get(c)})) or None,
             "calle": " / ".join(sorted({osm_b.get(c, {}).get("road") for c in ids if osm_b.get(c, {}).get("road")})) or None,
             "c": u["c"], "v": u["v"], "part": u["v"] / u["c"] * 100, "sh": {k: share(u["g"], k, val) for k in PARTIES}, "votes": u["g"],
             "pc": u["pc"], "pv": u["pv"], "ppart": u["pv"] / u["pc"] * 100 if u["pc"] else None,
             "psh": {k: share(u["pg"], k, pval) for k in PARTIES}, "pvotes": u["pg"], "merged": len(ids) > 1,
             "poi": {k: sum((poi_sec.get(c) or {}).get(k, 0) for c in ids) for k, _ in POI_CATS},
             "area_km2": sum(polys[c].area for c in ids if c in polys) * (111.32 * 111.32 * math.cos(math.radians(35.29))),
             }
        r["d_part"] = r["part"] - r["ppart"]
        r["d"] = {k: (r["sh"][k] or 0) - (r["psh"][k] or 0) for k in PARTIES}
        r["d_votes"] = {k: u["g"].get(k, 0) - u["pg"].get(k, 0) for k in PARTIES}
        r["d_voters"] = u["v"] - u["pv"]
        r["d_censo"] = (u["c"] / u["pc"] - 1) * 100
        x = {}
        for k in ["renta_persona", "renta_mediana_uc", "f_salario", "f_pensiones", "f_desempleo", "f_otras_prest", "bajo_5000", "bajo_60med",
                  "sobre_200med", "gini", "p80p20", "edad_media", "menores18", "mayores65", "tam_hogar", "unipersonales", "espanola"]:
            x[k] = wavg(ids, lambda c, k=k: vals(c, 2024).get(k))
            x[k + "_22"] = wavg(ids, lambda c, k=k: vals(c, 2022).get(k))
        p24 = sum(vals(c, 2024).get("poblacion") or 0 for c in ids); p22 = sum(vals(c, 2022).get("poblacion") or 0 for c in ids)
        x["poblacion"] = p24
        x["d_poblacion"] = (p24 / p22 - 1) * 100 if p22 else None
        adult_esp = sum((vals(c, 2024).get("poblacion") or 0) * (vals(c, 2024).get("espanola") or 0) / 100 * (1 - (vals(c, 2024).get("menores18") or 0) / 100) for c in ids)
        x["adultos_esp"] = adult_esp
        x["censo_adultos_esp"] = u["c"] / adult_esp if adult_esp else None
        pop21 = sum(float(c21[c]["t1_1"]) for c in ids if c in c21)
        w21 = lambda f, den=None: (sum(c21v(c, f, den) * float(c21[c]["t1_1"]) for c in ids if c in c21) / pop21) if pop21 else None
        x.update({"c21_pob": pop21, "c21_nacidos_ext": w21("t6_1"), "c21_extranjeros": w21("t5_1"), "c21_est_sup": w21("t9_1"),
                  "c21_cursando_univ": w21("t8_1"), "c21_paro": w21("t10_1"), "c21_empleo": w21("t11_1"), "c21_actividad": w21("t12_1"),
                  "c21_otra_inact": w21("t15_1"), "c21_pens_invalidez": w21("t13_1"), "c21_estudiantes": w21("t16_1"),
                  "c21_casados": w21("t17_2"), "c21_alquiler": w21("t20_2", "t19_1"), "c21_no_principales": w21("t19_2", "t18_1"),
                  "c21_hogares5": w21("t22_5", "t21_1")})
        x["d_censo"] = r["d_censo"]
        r["x"] = x
        rows.append(r)
    rows.sort(key=lambda r: r["id"])

    # ── correlaciones con el cambio ──
    y_ps = [r["d"]["PSOE"] for r in rows]; y_pa = [r["d_part"] for r in rows]; y_pp = [r["d"]["PP"] for r in rows]
    hi = lambda r: r["dist"] in ("04", "05")
    cor = []
    for k, (lab, src, fm) in VARS.items():
        xs = [r["x"].get(k) for r in rows]
        if sum(v is not None for v in xs) < 10:
            continue
        cor.append({"k": k, "label": lab, "src": src, "fmt": fm, "r_psoe": corr(xs, y_ps), "rs_psoe": spearman(xs, y_ps), "r_part": corr(xs, y_pa),
                    "r_pp": corr(xs, y_pp), "r_psoe26": corr(xs, [r["sh"]["PSOE"] for r in rows]),
                    "hi": st.mean([r["x"][k] for r in rows if hi(r) and r["x"].get(k) is not None]),
                    "rest": st.mean([r["x"][k] for r in rows if not hi(r) and r["x"].get(k) is not None]),
                    "min": min(v for v in xs if v is not None), "max": max(v for v in xs if v is not None)})
    cor.sort(key=lambda c: -abs(c["r_psoe"] or 0))
    # modelo sencillo: cuánto del cambio del PSOE explican las dos variables más fuertes de cada fuente
    import numpy as np

    def r2(keys):
        X = [[r["x"][k] for r in rows] for k in keys]
        e = resid(y_ps, X)
        return 1 - sum(v * v for v in e) / sum((v - st.mean(y_ps)) ** 2 for v in y_ps)
    e2 = resid(y_ps, [[r["x"]["c21_paro"] for r in rows], [r["x"]["c21_nacidos_ext"] for r in rows]])
    sd2 = st.pstdev(e2) or 1
    for r, e in zip(rows, e2):
        r["res_psoe"] = float(e); r["res_z"] = float(e / sd2)
    bloc23 = [(r["psh"]["PSOE"] or 0) + (r["psh"]["CPM"] or 0) + (r["psh"]["SUMAR"] or 0) for r in rows]
    extra_cor = {"cpm23_dpsoe": corr([r["psh"]["CPM"] for r in rows], y_ps), "abst23_dpsoe": corr([100 - r["ppart"] for r in rows], y_ps),
                 "abst23_dpart": corr([100 - r["ppart"] for r in rows], y_pa), "dpart_dpsoe": corr(y_pa, y_ps),
                 "bloc23_psoe26": corr(bloc23, [r["sh"]["PSOE"] for r in rows])}
    models = [{"vars": ks, "r2": float(r2(ks))} for ks in (["c21_paro"], ["c21_nacidos_ext"], ["renta_persona"], ["c21_paro", "c21_nacidos_ext"],
                                                    ["f_otras_prest", "c21_nacidos_ext"], ["c21_paro", "espanola"])]
    # POI: densidad por 1.000 habitantes y correlación parcial (controlando paro y nacidos fuera)
    ctrl = [[r["x"]["c21_paro"] for r in rows], [r["x"]["c21_nacidos_ext"] for r in rows]]
    e_ps = resid(y_ps, ctrl); e_pa = resid(y_pa, ctrl)
    poi_cor = []
    for k, lab in POI_CATS:
        dens = [r["poi"][k] / max(1, r["x"]["poblacion"]) * 1000 for r in rows]
        has = [1 if r["poi"][k] else 0 for r in rows]
        e_x = resid(dens, ctrl)
        with_ = [r["d"]["PSOE"] for r, h in zip(rows, has) if h]; without = [r["d"]["PSOE"] for r, h in zip(rows, has) if not h]
        poi_cor.append({"k": k, "label": lab, "n": sum(r["poi"][k] for r in rows), "secs": sum(has),
                        "r_psoe": corr(dens, y_ps), "r_part": corr(dens, y_pa), "rp_psoe": corr(list(e_x), list(e_ps)), "rp_part": corr(list(e_x), list(e_pa)),
                        "with": st.mean(with_) if with_ else None, "without": st.mean(without) if without else None})

    # ── distritos ──
    dists = {}
    for r in rows:
        d = dists.setdefault(r["dist"], {"dist": r["dist"], "n": 0, "c": 0, "v": 0, "pc": 0, "pv": 0, "votes": {}, "pvotes": {}, "barrios": set()})
        d["n"] += 1
        for f in ("c", "v", "pc", "pv"):
            d[f] += r[f]
        for k, v in r["votes"].items():
            d["votes"][k] = d["votes"].get(k, 0) + v
        for k, v in r["pvotes"].items():
            d["pvotes"][k] = d["pvotes"].get(k, 0) + v
        if r["barrio"]:
            d["barrios"].update(r["barrio"].split(" / "))
    dist_out = []
    for k, d in sorted(dists.items()):
        val = sum(v for g, v in d["votes"].items()); pval = sum(v for g, v in d["pvotes"].items())
        code = "52001" + k
        dx = {kk: vals(code, 2024).get(kk) for kk in ("renta_persona", "f_otras_prest", "f_desempleo", "bajo_60med", "gini", "espanola", "menores18", "poblacion")}
        dx["renta_persona_22"] = vals(code, 2022).get("renta_persona")
        drows = [r for r in rows if r["dist"] == k]
        cp = sum(r["x"]["c21_pob"] for r in drows) or 1
        for f in ("c21_paro", "c21_nacidos_ext", "c21_est_sup"):
            dx[f] = sum(r["x"][f] * r["x"]["c21_pob"] for r in drows) / cp
        dist_out.append({"dist": k, "n": d["n"], "c": d["c"], "pc": d["pc"], "part": d["v"] / d["c"] * 100, "ppart": d["pv"] / d["pc"] * 100,
                         "sh": {p: d["votes"].get(p, 0) / val * 100 for p in PARTIES}, "psh": {p: d["pvotes"].get(p, 0) / pval * 100 for p in PARTIES},
                         "votes": d["votes"], "pvotes": d["pvotes"], "barrios": sorted(d["barrios"]), "x": dx})

    # ── mesas: banderas descriptivas ──
    by_d = {}
    for m in out_m:
        if "p" in m:
            m["d_psoe"] = m["sh"]["PSOE"] - m["p"]["sh"]["PSOE"]
            m["d_part"] = m["part"] - m["p"]["part"]
            m["d_late"] = (m["late"] - m["p"]["late"]) if m["late"] is not None and m["p"]["late"] is not None else None
            m["d_censo"] = (m["c"] / m["p"]["c"] - 1) * 100
            by_d.setdefault(m["dist"], []).append(m)
    allm = [m for m in out_m if "p" in m]
    late26 = [m["late"] for m in out_m if m["late"] is not None]
    for m in out_m:
        f = []
        null_pct = m["n"] / m["v"] * 100 if m["v"] else 0
        if m.get("bad_av"):
            f.append(("avance", f"el avance de las 18:00 ({m['bad_av']:.0f} %) supera la participación final ({m['part']:.0f} %): error en el dato del avance"))
        if null_pct > 3:
            f.append(("nulos", f"nulos {null_pct:.1f} %"))
        if m["late"] is not None and rz(m["late"], late26) > 3:
            f.append(("tardio", f"voto tardío {m['late']:.0f} % (mediana {st.median(late26):.0f} %)"))
        if "p" in m:
            ref = by_d.get(m["dist"], allm)
            if len(ref) >= 4 and abs(rz(m["d_psoe"], [x["d_psoe"] for x in ref])) > 3:
                f.append(("psoe", f"Δ PSOE {m['d_psoe']:+.1f} frente a {st.median([x['d_psoe'] for x in ref]):+.1f} en su distrito"))
            if len(ref) >= 4 and abs(rz(m["d_part"], [x["d_part"] for x in ref])) > 3:
                f.append(("part", f"Δ participación {m['d_part']:+.1f} frente a {st.median([x['d_part'] for x in ref]):+.1f} en su distrito"))
            if abs(m["d_censo"]) > 8:
                f.append(("censo", f"censo {m['d_censo']:+.1f} % frente a 2023"))
        m["flags"] = [(k, re.sub(r'(\d)\.(\d)', r'\1,\2', x).replace('+', '+').replace('-', '−')) for k, x in f]
    # divergencia entre mesas de una misma sección: 2026 frente a 2023
    bysec = {}
    for m in out_m:
        bysec.setdefault(m["cusec"], []).append(m)
    intra = []
    for c, ms in bysec.items():
        if len(ms) < 2 or not all("p" in m for m in ms):
            continue
        s26 = [m["sh"]["PSOE"] for m in ms]; s23 = [m["p"]["sh"]["PSOE"] for m in ms]
        p26 = [m["part"] for m in ms]; p23_ = [m["p"]["part"] for m in ms]
        intra.append({"sec": c[5:7] + "-" + c[7:], "mesas": [m["mesa"] for m in ms], "gap26": max(s26) - min(s26), "gap23": max(s23) - min(s23),
                      "pgap26": max(p26) - min(p26), "pgap23": max(p23_) - min(p23_), "psoe26": s26, "psoe23": s23})
        if (max(s26) - min(s26)) - (max(s23) - min(s23)) > 12:
            hi_m = ms[s26.index(max(s26))]
            hi_m["flags"].append(("interna", f"se separa {max(s26) - min(s26):.0f} pts de otra mesa de su sección (en 2023, {max(s23) - min(s23):.0f})"))

    # ── voto tardío por distrito ──
    late = []
    for k in sorted(dists):
        ms = [m for m in out_m if m["dist"] == k]
        def agg(sel, f):
            vv = sum(f(m)[0] for m in sel); cc = sum(f(m)[1] for m in sel)
            return vv / cc * 100 if cc else None
        v18_26 = sum(m["c"] * m["a18"] / 100 for m in ms if m["a18"] is not None); v_26 = sum(m["v"] for m in ms if m["a18"] is not None)
        v14_26 = sum(m["c"] * m["a14"] / 100 for m in ms if m["a14"] is not None and m["a18"] is not None); c26 = sum(m["c"] for m in ms if m["a18"] is not None)
        pm = [m for m in ms if "p" in m]
        late.append({"dist": k, "a14": v14_26 / c26 * 100, "a18": v18_26 / c26 * 100, "fin": v_26 / c26 * 100, "late": (v_26 - v18_26) / v_26 * 100,
                     "p_a14": sum(m["p"]["a14"] * m["p"]["c"] for m in pm) / sum(m["p"]["c"] for m in pm),
                     "p_a18": sum(m["p"]["a18"] * m["p"]["c"] for m in pm) / sum(m["p"]["c"] for m in pm),
                     "p_fin": sum(m["p"]["v"] for m in pm) / sum(m["p"]["c"] for m in pm) * 100,
                     "p_late": sum(m["p"]["v"] - m["p"]["a18"] * m["p"]["c"] / 100 for m in pm) / sum(m["p"]["v"] for m in pm) * 100})
    # relación entre el voto tardío de la mesa y el PSOE
    lm = [m for m in out_m if m["late"] is not None]
    late_corr = {"r_late_psoe26": corr([m["late"] for m in lm], [m["sh"]["PSOE"] for m in lm]),
                 "r_dlate_dpsoe": corr([m.get("d_late") for m in lm], [m.get("d_psoe") for m in lm])}
    # ¿llegan los nuevos votantes al PSOE? pendiente Δvotos PSOE ~ Δvotantes por sección
    xs = [r["d_voters"] for r in rows]; ys = [r["d_votes"]["PSOE"] for r in rows]
    mx, my = st.mean(xs), st.mean(ys)
    slope = sum((a - mx) * (b - my) for a, b in zip(xs, ys)) / sum((a - mx) ** 2 for a in xs)
    ys2 = [r["d_votes"]["PP"] for r in rows]; my2 = st.mean(ys2)
    slope_pp = sum((a - mx) * (b - my2) for a, b in zip(xs, ys2)) / sum((a - mx) ** 2 for a in xs)

    # ── totales y transferencias ──
    tot = {}
    for y, src in (("2026", out_m), ("2023", [dict(c=p["c"], v=p["v"], n=p["n"], b=p["b"], g=p["g"]) for p in prev.values()])):
        c = sum(m["c"] for m in src); v = sum(m["v"] for m in src); n = sum(m["n"] for m in src); b = sum(m["b"] for m in src)
        g = {}
        for m in src:
            for k, x in m["g"].items():
                g[k] = g.get(k, 0) + x
        tot[y] = {"c": c, "v": v, "n": n, "b": b, "g": g, "part": v / c * 100, "sh": {k: g.get(k, 0) / (v - n) * 100 for k in g}}
    # contexto nacional: subida de la participación por provincia y secciones con más de 25 puntos
    pvt = {}
    big = [0, 0]
    for x in D["sections"]:
        if "p" not in x:
            continue
        a = pvt.setdefault(x["prov"], [0, 0, 0, 0])
        a[0] += x["v"]; a[1] += x["c"]; a[2] += x["p"]["v"]; a[3] += x["p"]["c"]
        if x["c"] > 300 and x["v"] / x["c"] * 100 - x["p"]["v"] / x["p"]["c"] * 100 > 25:
            big[0 if x["prov"] == "52" else 1] += 1
    rank_p = sorted(((D["meta"]["provinces"][k], a[0] / a[1] * 100 - a[2] / a[3] * 100) for k, a in pvt.items()), key=lambda t: -t[1])
    context = {"prov_rank": rank_p[:5], "big_mel": big[0], "big_rest": big[1]}
    hist = json.load(open(os.path.join(DATA, "participacion_historica.json"), encoding="utf-8"))["communities"].get("19", {})
    TR = json.load(open(transfer, encoding="utf-8"))
    tp = TR["prov"].get("52")
    cand26 = {}
    for m in out_m:
        for k, v in m["sig"].items():
            cand26[k] = cand26.get(k, 0) + v
    out = {"totals": tot, "hist": hist, "cand23": cand23, "cand26": cand26,
           "cand23_detail": sorted([(cands[c]["siglas"], cands[c].get("name", ""), sum(v.get(c, 0) for k, v in v23.items() if k[0] == "52")) for c in cands
                                    if any(k[0] == "52" and c in v for k, v in v23.items())], key=lambda x: -x[2]),
           "mesas": out_m, "rows": rows, "dists": dist_out, "corr": cor, "models": models, "poi": poi_cor, "poi_notable": notable,
           "poi_meta": {"date": poi.get("date"), "n": len(poi["elements"])}, "intra": intra, "late": late, "late_corr": late_corr,
           "context": context, "slope_psoe": slope, "slope_pp": slope_pp, "extra_cor": extra_cor, "vars": VARS, "poi_cats": POI_CATS,
           "transfer": {"orig": TR["orig"], "dest": TR["dest"], "M": tp["M"], "P": tp["P"], "hete": tp["hete"], "unc": tp["P_half_diff"]} if tp else None}
    out["part_psoe"] = part_psoe(out_m, D)
    out["poi_points"] = [{"lon": e["lon"], "lat": e["lat"], "cat": poi_cat(e["tags"])} for e in poi["elements"] if poi_cat(e["tags"])]
    json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"), default=lambda o: float(o) if hasattr(o, "item") else list(o))
    write_xlsx(out, xlsx)
    print(extra_cor)
    print("mesas", len(out_m), "con pareja 2023", len(allm), "· unidades", len(rows), "· banderas", sum(1 for m in out_m if m["flags"]))
    print("pendiente ΔPSOE/Δvotantes", round(slope, 2), "PP", round(slope_pp, 2), late_corr)
    for c in cor[:12]:
        print(f"{c['label'][:50]:50} r={c['r_psoe']:+.2f} rs={c['rs_psoe']:+.2f} rpart={c['r_part']:+.2f} hi={c['hi']:.1f} resto={c['rest']:.1f}")
    for p in poi_cor:
        print(p)
    for m in models:
        print(m)


def write_xlsx(o, path):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    wb = Workbook()
    hdr = PatternFill("solid", fgColor="0E2A47")

    def sheet(ws, head, data, widths=None):
        ws.append(head)
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF"); c.fill = hdr; c.alignment = Alignment(wrap_text=True, vertical="center")
        for r in data:
            ws.append([round(v, 2) if isinstance(v, float) else v for v in r])
        ws.freeze_panes = "B2"
        for i, w in enumerate(widths or [], 1):
            ws.column_dimensions[ws.cell(1, i).column_letter].width = w
    ws = wb.active; ws.title = "Mesas"
    P = ["PSOE", "PP", "VOX", "SALF", "SUMAR", "CPM", "OTROS"]
    sheet(ws, ["Mesa", "Distrito", "Sección", "Censo 2026", "Censo 2023", "Δ censo %", "Votantes", "Partic. 2026", "Partic. 2023", "Δ partic.",
               "14:00 2026", "18:00 2026", "Voto tardío 2026 %", "14:00 2023", "18:00 2023", "Voto tardío 2023 %", "Nulos", "Blancos"]
          + [f"{p} 2026 %" for p in P] + [f"{p} 2023 %" for p in P] + ["Δ PSOE", "Δ PP", "Avisos"],
          [[m["id"], m["dist"], m["sec"], m["c"], m.get("p", {}).get("c"), m.get("d_censo"), m["v"], m["part"], m.get("p", {}).get("part"), m.get("d_part"),
            m["a14"], m["a18"], m["late"], m.get("p", {}).get("a14"), m.get("p", {}).get("a18"), m.get("p", {}).get("late"), m["n"], m["b"]]
           + [m["sh"][p] for p in P] + [m.get("p", {}).get("sh", {}).get(p) for p in P]
           + [m.get("d_psoe"), (m["sh"]["PP"] - m["p"]["sh"]["PP"]) if "p" in m else None, "; ".join(t for _, t in m["flags"])] for m in o["mesas"]],
          [11, 8, 8] + [10] * 40)
    ws = wb.create_sheet("Secciones")
    xk = list(o["vars"].keys())
    sheet(ws, ["Sección", "Barrio (OSM)", "Censo 2026", "Censo 2023", "Partic. 2026", "Partic. 2023"] + [f"{p} 2026 %" for p in P] + [f"{p} 2023 %" for p in P]
          + [o["vars"][k][0] + " · " + o["vars"][k][1] for k in xk] + [lab for _, lab in o["poi_cats"]],
          [[r["label"], r["barrio"], r["c"], r["pc"], r["part"], r["ppart"]] + [r["sh"][p] for p in P] + [r["psh"][p] for p in P]
           + [r["x"].get(k) for k in xk] + [r["poi"][k] for k, _ in o["poi_cats"]] for r in o["rows"]], [14, 30] + [11] * 80)
    ws = wb.create_sheet("Distritos")
    sheet(ws, ["Distrito", "Secciones", "Barrios (OSM)", "Censo 2026", "Censo 2023", "Partic. 2026", "Partic. 2023"] + [f"{p} 2026 %" for p in P] + [f"{p} 2023 %" for p in P]
          + ["Renta/persona 2024", "Renta/persona 2022", "% otras prestaciones", "% bajo 60 % mediana", "Gini", "% española", "Paro 2021", "Nacidos fuera 2021", "Estudios sup. 2021"],
          [[d["dist"], d["n"], ", ".join(d["barrios"]), d["c"], d["pc"], d["part"], d["ppart"]] + [d["sh"][p] for p in P] + [d["psh"][p] for p in P]
           + [d["x"].get(k) for k in ("renta_persona", "renta_persona_22", "f_otras_prest", "bajo_60med", "gini", "espanola", "c21_paro", "c21_nacidos_ext", "c21_est_sup")] for d in o["dists"]],
          [9, 9, 50] + [11] * 30)
    ws = wb.create_sheet("Correlaciones")
    sheet(ws, ["Indicador", "Fuente", "r con Δ PSOE", "Spearman con Δ PSOE", "r con Δ participación", "r con Δ PP", "r con PSOE 2026", "Media distritos 4-5", "Media resto"],
          [[c["label"], c["src"], c["r_psoe"], c["rs_psoe"], c["r_part"], c["r_pp"], c["r_psoe26"], c["hi"], c["rest"]] for c in o["corr"]], [50, 14] + [13] * 8)
    ws = wb.create_sheet("Servicios (OSM)")
    sheet(ws, ["Categoría", "Centros", "Secciones con alguno", "r densidad-Δ PSOE", "r parcial (control paro y nacidos fuera)", "Δ PSOE con", "Δ PSOE sin"],
          [[p["label"], p["n"], p["secs"], p["r_psoe"], p["rp_psoe"], p["with"], p["without"]] for p in o["poi"]], [38] + [14] * 7)
    ws2 = wb.create_sheet("Centros destacados")
    sheet(ws2, ["Sección", "Categoría", "Nombre", "Tipo", "Religión"], [[n["sec"][5:], n["cat"], n["name"], n["type"], n["religion"]] for n in o["poi_notable"]], [12, 16, 50, 18, 12])
    ws = wb.create_sheet("Metodología")
    for line in [
        "Melilla, mesa a mesa · Elecciones generales 29N 2026 (Congreso) frente a julio de 2023. Sin voto CERA.",
        "2026: recuento provisional por mesa de la API del Ministerio del Interior (getEscrutinio, getAvances). 2023: Infoelectoral (02202307_MESA).",
        "Mesas comparadas con su mesa de 2023 cuando tienen la misma letra y el censo cambia menos de un 15-20 %.",
        "Secciones 08-001 y 08-002: cambiaron de límites; se comparan juntas.",
        "Voto tardío: votantes al cierre menos los contados en el avance de las 18:00, sobre el total de votantes. Incluye el voto de 18 a 20 h y el voto por correo.",
        "INE: Atlas de Distribución de Renta de los Hogares (2022 y 2024) por sección y distrito; Censo de Población y Viviendas 2021, indicadores por sección (datos provisionales del INE).",
        "Adultos españoles estimados: población × % española × (1 − % menores de 18), ADRH 2024.",
        "Barrios y servicios: OpenStreetMap (© colaboradores de OpenStreetMap, ODbL). La cobertura de OSM es desigual: faltan centros, sobre todo comercios.",
        "Avisos de mesa: descriptivos, para revisar en el escrutinio general. No prueban ninguna irregularidad.",
        "Correlaciones entre secciones, no entre personas (falacia ecológica); con 43 unidades, una correlación de ±0,30 es apenas significativa.",
    ]:
        ws.append([line])
    ws.column_dimensions["A"].width = 140
    wb.save(path)


if __name__ == "__main__":
    main(*sys.argv[1:6])
