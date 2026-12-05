"""Comprobaciones del día 1 y resumen para la web (malla común y equivalencias).

    python tools/espacial/validar.py [--datos DIR] [--malla 2026] [--censo-2023 AAAA]

Lee DIR/geom/*.json (validación de cada año) y elecciones/data/espacial/equivalencias/*.parquet y escribe:

* elecciones/data/espacial/resumen.json: años, secciones, clases de cambio, comprobaciones, contraste
  con la web, provincias de control y cambios de municipios. Si alguna comprobación obligatoria falla,
  termina con error.
* elecciones/data/espacial/estabilidad.json: para cada sección de la malla, desde qué año conserva
  su código y sus límites (para el mapa de calidad).
"""

import argparse
import datetime as dt
import glob
import json
import os
import sys

import numpy as np
import pyarrow.parquet as pq

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from descargar import datos_dir  # noqa: E402

OUT = os.path.join(ROOT, "elecciones", "data", "espacial")
EQ = os.path.join(OUT, "equivalencias")
CONTROL = {"28": "Madrid", "42": "Soria", "30": "Murcia"}
NOMBRES_PROV = {}
AREA_TOL = 0.5   # % de variación de superficie provincial admitida entre un año y la malla


def tabla(anio):
    t = pq.read_table(os.path.join(EQ, f"{anio}.parquet")).to_pydict()
    return t


def censo_2023():
    out = {}
    for f in sorted(glob.glob(os.path.join(ROOT, "elecciones", "data", "mesas2023", "*.json"))):
        with open(f, encoding="utf-8") as fh:
            for k, v in json.load(fh)["sections"].items():
                out[k] = v["c"]
    return out


def secciones_eleccion():
    """Secciones de las elecciones del 29N (datos públicos del análisis) y comparables de la web."""
    filas, cmp_ = {}, set()
    for f in sorted(glob.glob(os.path.join(ROOT, "elecciones", "data", "analisis", "secciones", "*.json"))):
        with open(f, encoding="utf-8") as fh:
            d = json.load(fh)
        ci = {c: i for i, c in enumerate(d["columnas"])}
        for r in d["filas"]:
            filas[r[ci["id"]]] = r[ci["c"]]
            if r[ci["cmp"]]:
                cmp_.add(r[ci["id"]])
    with open(os.path.join(ROOT, "elecciones", "data", "analisis", "manifest.json"), encoding="utf-8") as fh:
        man = json.load(fh)
    cmp_ |= set(man["conciliacion"]["secciones"]["sin_votos_validos"])   # comparables antes de quitar las sin votos válidos
    sin = man["conciliacion"]["mesas"]["sin_escrutar"]
    return filas, cmp_, sin


def proyectar(valores, t):
    """Lleva un valor por sección de origen a la malla con los pesos de la tabla."""
    out = {}
    for o, dd, w in zip(t["origen"], t["destino"], t["peso"]):
        if o in valores:
            out[dd] = out.get(dd, 0.0) + valores[o] * w
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    ap.add_argument("--censo-2023", type=int, default=None, help="año de cartografía para las secciones de julio de 2023")
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    with open(os.path.join(ROOT, "elecciones", "static", "elecciones", "data", "provinces.geojson"), encoding="utf-8") as f:
        NOMBRES_PROV.update({x["properties"]["code"]: x["properties"]["name"] for x in json.load(f)["features"]})
    anios = sorted(int(os.path.basename(f)[:4]) for f in glob.glob(os.path.join(EQ, "*.parquet")))
    G = {y: json.load(open(os.path.join(d, "geom", f"{y}.json"), encoding="utf-8")) for y in anios}
    E = {y: json.load(open(os.path.join(EQ, f"{y}.json"), encoding="utf-8")) for y in anios}
    M = G[a.malla]
    checks = []

    def chk(nombre, ok, detalle="", obligatoria=True):
        checks.append({"nombre": nombre, "ok": bool(ok), "detalle": detalle, "obligatoria": obligatoria})

    # ── geometrías de cada año ──
    years = []
    for y in anios:
        g = G[y]
        var = {p: (g["area_prov_km2"].get(p, 0) / M["area_prov_km2"][p] - 1) * 100 for p in M["area_prov_km2"]}
        fuera = {p: round(v, 2) for p, v in var.items() if abs(v) > AREA_TOL}
        years.append({"anio": y, "secciones": g["secciones"], "registros": g["registros"], "provincias": len(g["provincias"]),
                      "reparadas": g["geometrias_no_validas"], "codigos_repetidos": g["codigos_repetidos"],
                      "codigos_no_validos": g["n_codigos_no_validos"], "provincia_deducida": g.get("provincia_deducida", {}),
                      "transformaciones": g["transformaciones"], "area_km2": round(sum(g["area_prov_km2"].values()), 1),
                      "area_fuera_tolerancia": fuera, "clases": E[y]["clases"], "pct_clases": E[y]["pct_clases"],
                      "dudosas": E[y]["dudosas"], "sin_pieza": E[y]["sin_pieza"], "municipio_cambiado": E[y]["municipio_cambiado"],
                      "filas": E[y]["filas"]})
        chk(f"{y}: 52 provincias", len(g["provincias"]) == 52)
        chk(f"{y}: geometrías válidas tras reparar", g["no_validas_tras_reparar"] == 0, str(g["no_validas_tras_reparar"]))
        chk(f"{y}: códigos no válidos descartados < 0,1 %", g["n_codigos_no_validos"] < 0.001 * g["registros"],
            f"{g['n_codigos_no_validos']} de {g['registros']}")
        chk(f"{y}: superficie provincial estable (±{AREA_TOL} %)", not fuera, json.dumps(fuera), obligatoria=False)

    # ── equivalencias: los pesos de cada origen suman 1 ──
    T = {y: tabla(y) for y in anios}
    for y in anios:
        s = {}
        for o, w in zip(T[y]["origen"], T[y]["peso"]):
            s[o] = s.get(o, 0.0) + w
        mal = sum(1 for v in s.values() if abs(v - 1) > 1e-5)
        chk(f"{y}: pesos suman 1 en cada sección de origen", mal == 0, f"{mal} secciones", True)
        chk(f"{y}: todas las secciones de origen tienen destino", len(s) == G[y]["secciones"], f"{len(s)} / {G[y]['secciones']}")

    # ── censo de julio de 2023 llevado a la malla ──
    c23 = censo_2023()
    cand = [y for y in (2023, 2024, 2022) if y in T]
    cover = {y: len(set(c23) & set(T[y]["origen"])) for y in cand}
    y23 = a.censo_2023 or max(cover, key=cover.get)
    t23 = T[y23]
    sin_geo = {k: v for k, v in c23.items() if k not in set(t23["origen"])}
    proy = proyectar(c23, t23)
    mun_src, mun_dst = {}, {}
    camb = {o for o, m in zip(t23["origen"], t23["municipio_cambiado"]) if m}
    for k, v in c23.items():
        if k in sin_geo or k in camb:
            continue
        mun_src[k[:5]] = mun_src.get(k[:5], 0) + v
    for o, dd, w, m in zip(t23["origen"], t23["destino"], t23["peso"], t23["municipio_cambiado"]):
        if o in c23 and not m:
            mun_dst[dd[:5]] = mun_dst.get(dd[:5], 0.0) + c23[o] * w
    dif = {m: mun_dst.get(m, 0) - v for m, v in mun_src.items()}
    maxdif = max(abs(x) for x in dif.values())
    censo23 = {"cartografia": y23, "cobertura_por_anio": cover, "secciones_2023": len(c23), "censo_2023": sum(c23.values()),
               "sin_contorno": len(sin_geo), "censo_sin_contorno": sum(sin_geo.values()), "ejemplos_sin_contorno": sorted(sin_geo)[:20],
               "municipios": len(mun_src), "max_diferencia_municipal": maxdif,
               "censo_proyectado": round(sum(proy.values()), 3),
               "municipios_cambiados": sorted({o[:5] for o in camb})}
    chk("Censo de 2023 conservado en cada municipio al llevarlo a la malla", maxdif < 0.01, f"máx. {maxdif:.6f} electores")
    chk("Secciones de 2023 con contorno en su cartografía ≥ 99 %", len(sin_geo) <= 0.01 * len(c23), f"{len(sin_geo)} sin contorno")

    # ── secciones del 29N frente a la malla ──
    el, cmp_web, sin_escr = secciones_eleccion()
    malla = set(T[a.malla]["destino"]) if a.malla in T else set()
    sin_contorno = sorted(set(el) - malla)
    elec = {"secciones": len(el), "con_contorno": len(set(el) & malla), "sin_contorno": len(sin_contorno),
            "censo_sin_contorno": sum(el[k] for k in sin_contorno), "ejemplos_sin_contorno": sin_contorno[:30],
            "malla_sin_mesas": sorted(malla - set(el))[:50], "n_malla_sin_mesas": len(malla - set(el)),
            "mesas_sin_escrutar": sin_escr}
    chk("Secciones del 29N con contorno en la malla ≥ 99 %", elec["con_contorno"] >= 0.99 * len(el),
        f"{elec['con_contorno']} de {len(el)}")

    # ── contraste con las comparables de la web (código y censo) ──
    ident = {o for o, c in zip(t23["origen"], t23["clase"]) if c in ("identica", "retocada")}
    estricta = {o for o, c in zip(t23["origen"], t23["clase"]) if c == "identica"}
    cmpw = {k for k in cmp_web}
    a_ = len(cmpw & ident)
    no_ident = sorted(cmpw - ident)
    clase_de = {}
    for o, c in zip(t23["origen"], t23["clase"]):
        clase_de[o] = c
    contraste = {"comparables_web": len(cmpw), "comparables_mismos_limites": a_, "pct": round(a_ / len(cmpw) * 100, 2),
                 "comparables_identicas": len(cmpw & estricta), "pct_identicas": round(len(cmpw & estricta) / len(cmpw) * 100, 2),
                 "comparables_con_cambio_de_limites": len(no_ident),
                 "por_clase": {c: sum(1 for k in no_ident if clase_de.get(k) == c) for c in sorted({clase_de.get(k, "sin_contorno") for k in no_ident})},
                 "ejemplos": no_ident[:40],
                 "identicas_no_comparables": len((ident & set(el)) - cmpw),
                 "nota": "La web compara una sección con 2023 si conserva código y su censo cambia entre −15 % y +20 %. "
                         "Aquí se compara la geometría: mismos límites = idéntica (mismo código, Jaccard ≥ 0,97) o retocada "
                         "(mismo código, ≥ 90 % de superficie común en ambos sentidos)."}
    chk("Comparables de la web con los mismos límites ≥ 99 %", contraste["pct"] >= 99, f"{contraste['pct']} %")

    # ── provincias de control ──
    ctrl = {}
    for p, nombre in CONTROL.items():
        filas = []
        for y in anios:
            t = T[y]
            cl = {}
            seen = set()
            for o, c in zip(t["origen"], t["clase"]):
                if o[:2] == p and o not in seen:
                    seen.add(o)
                    cl[c] = cl.get(c, 0) + 1
            filas.append({"anio": y, "secciones": G[y]["secciones_prov"].get(p, 0), "area_km2": G[y]["area_prov_km2"].get(p),
                          "clases": cl})
        mun = {k: v for k, v in dif.items() if k[:2] == p}
        ctrl[p] = {"nombre": nombre, "anios": filas, "municipios": len(mun),
                   "max_diferencia_censo_municipal": max((abs(v) for v in mun.values()), default=0),
                   "censo_2023": sum(v for k, v in c23.items() if k[:2] == p),
                   "censo_2023_proyectado": round(sum(v for k, v in proy.items() if k[:2] == p), 3)}
        chk(f"Control {nombre}: censo de 2023 conservado", abs(ctrl[p]["censo_2023"] - ctrl[p]["censo_2023_proyectado"]) < 0.5
            or any(k[:2] == p for k in camb) or any(k[:2] == p for k in sin_geo),
            f"{ctrl[p]['censo_2023']} → {ctrl[p]['censo_2023_proyectado']}")

    # ── municipios que aparecen o desaparecen (fusiones y segregaciones) ──
    eventos = []
    prev = None
    for y in anios:
        mun = {o[:5] for o in T[y]["origen"]}
        if prev is not None:
            ida, nueva = sorted(prev[1] - mun), sorted(mun - prev[1])
            if ida or nueva:
                # destino en la malla de los municipios que desaparecen, según la tabla del año anterior
                t = T[prev[0]]
                dest = {}
                for o, dd, w in zip(t["origen"], t["destino"], t["peso"]):
                    if o[:5] in ida:
                        dest.setdefault(o[:5], {})
                        dest[o[:5]][dd[:5]] = dest[o[:5]].get(dd[:5], 0) + w
                eventos.append({"de": prev[0], "a": y, "desaparecen": ida, "aparecen": nueva,
                                "destino_en_malla": {m: max(v, key=v.get) for m, v in dest.items()}})
        prev = (y, mun)

    # ── estabilidad de cada sección de la malla ──
    estable = {}
    tm = T.get(a.malla)
    if tm:
        vivas = set(tm["destino"])
        estable = {c: a.malla for c in vivas}
        for y in sorted(anios, reverse=True):
            if y == a.malla:
                continue
            ide = {o for o, c in zip(T[y]["origen"], T[y]["clase"]) if c == "identica"}
            vivas &= ide
            for c in vivas:
                estable[c] = y
    hist = {}
    for v in estable.values():
        hist[v] = hist.get(v, 0) + 1
    corte = max((y for y in anios if y <= 2011), default=min(anios))
    provs = {}
    for c, desde in estable.items():
        q = provs.setdefault(c[:2], {"secciones": 0, "desde_corte": 0, "desde_inicio": 0})
        q["secciones"] += 1
        q["desde_corte"] += desde <= corte
        q["desde_inicio"] += desde == min(anios)
    for p, q in provs.items():
        q["nombre"] = NOMBRES_PROV.get(p, p)
        q["pct_desde_corte"] = round(q["desde_corte"] / q["secciones"] * 100, 1)
        q["pct_desde_inicio"] = round(q["desde_inicio"] / q["secciones"] * 100, 1)

    oblig = [c for c in checks if c["obligatoria"] and not c["ok"]]
    res = {"formato": 1, "generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "malla": a.malla,
           "secciones_malla": M["secciones"], "anios": years, "censo_2023": censo23, "eleccion_29n": elec,
           "contraste_web": contraste, "control": ctrl, "municipios": eventos,
           "estabilidad": {"hist": dict(sorted(hist.items())), "corte": corte, "inicio": min(anios),
                           "desde_corte": sum(v for k, v in hist.items() if k <= corte),
                           "desde_inicio": hist.get(min(anios), 0), "provincias": dict(sorted(provs.items()))},
           "comprobaciones": checks}
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "resumen.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    with open(os.path.join(OUT, "estabilidad.json"), "w", encoding="utf-8") as f:
        json.dump({"malla": a.malla, "desde": dict(sorted(estable.items()))}, f, ensure_ascii=False, separators=(",", ":"))
    for c in checks:
        if not c["ok"]:
            print(("FALLO " if c["obligatoria"] else "aviso ") + c["nombre"] + " · " + c["detalle"][:200])
    print(f"{len(checks) - sum(1 for c in checks if not c['ok'])} de {len(checks)} comprobaciones correctas; "
          f"{len(oblig)} obligatorias fallan")
    return 1 if oblig else 0


if __name__ == "__main__":
    sys.exit(main())
