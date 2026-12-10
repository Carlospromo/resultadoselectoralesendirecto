"""Día 2: la serie del Congreso (2016-2026) llevada a la malla común de secciones de 2026.

    python tools/espacial/serie.py [--datos .espacial] [--malla 2026]

Para cada elección de elecciones/data/historico/congreso_AAAAMM.json:

1. elige la cartografía del INE con la que mejor casan sus códigos de sección (el año de la elección
   o el anterior o el siguiente: el seccionado es de 1 de enero y la elección usa el de su fecha);
2. reparte cada sección entre las secciones de la malla con los pesos de
   elecciones/data/espacial/equivalencias/AAAA.parquet (superficie, dentro del mismo municipio);
3. si una sección no tiene contorno en esa cartografía pero su código existe en la malla, va entera a
   esa sección (se marca); si no, queda fuera y se cuenta por provincia.

Se proyectan censo, votantes, nulos, blancos y los votos de los bloques comparables (BLOQUES). El
voto exterior (CERA) no tiene sección y no entra.

Salida (al repositorio):
* elecciones/data/espacial/serie_congreso.parquet: una fila por sección de la malla y elección, con
  los valores proyectados y «exacta» (parte del censo que llega de secciones con los mismos límites:
  idéntica, retocada o recodificada; 1 = sin reparto por superficie).
* elecciones/data/espacial/serie_congreso.json: comprobaciones, totales y pérdidas por elección,
  y la evolución nacional por bloques; lo muestra /interno/espacial/.
Termina con error si falla alguna comprobación obligatoria.
"""

import argparse
import collections
import datetime as dt
import glob
import json
import os
import sys

import pyarrow as pa
import pyarrow.parquet as pq

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from descargar import datos_dir  # noqa: E402
from edificios import pesos_elegidos  # noqa: E402

HIST = os.path.join(ROOT, "elecciones", "data", "historico")
ESP = os.path.join(ROOT, "elecciones", "data", "espacial")
# Bloques comparables entre 2016 y 2026 (a partir de parties.HIST_GROUPS).
BLOQUES = {
    "PP": ["PP", "NAVARRA_SUMA"],          # Navarra Suma (UPN, PP y Cs en Navarra, 2019); UPN va con el PP en 2023
    "PSOE": ["PSOE"], "VOX": ["VOX"], "CS": ["CS"],
    "IZQ": ["UP", "MASPAIS"],              # Unidas Podemos, Sumar, Frente Amplio, Podemos, Más País, Compromís
    "NAC": ["ERC", "JUNTS", "CUP", "BILDU", "PNV", "BNG", "CC", "ADELANTE"],
    "SALF": ["SALF"], "OTROS": ["OTROS"],
}
VARS = ["c", "v", "n", "b"] + list(BLOQUES)
EXACTAS = {"identica", "retocada", "recodificada"}


def cargar_eleccion(path):
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    ci = {c: i for i, c in enumerate(d["columnas"])}
    filas = {}
    for r in d["filas"]:
        x = {k: r[ci[k]] for k in ("c", "v", "n", "b")}
        for b, gs in BLOQUES.items():
            x[b] = sum(r[ci[g]] for g in gs if g in ci)
        filas[r[0]] = x
    return d, filas


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    eq_dir = os.path.join(ESP, "equivalencias")
    disponibles = sorted(int(os.path.basename(f)[:4]) for f in glob.glob(os.path.join(eq_dir, "*.parquet")))
    malla = set(pq.read_table(os.path.join(d, "geom", f"{a.malla}.parquet"), columns=["cusec"])["cusec"].to_pylist())
    checks, resumen, cols = [], [], {k: [] for k in ["cusec", "eleccion", "exacta"] + VARS}

    def chk(nombre, ok, detalle="", obligatoria=True):
        checks.append({"nombre": nombre, "ok": bool(ok), "detalle": detalle, "obligatoria": obligatoria})

    for path in sorted(glob.glob(os.path.join(HIST, "congreso_*.json"))):
        D, F = cargar_eleccion(path)
        clave, anio = D["proceso"], int(D["proceso"][:4])
        cand = [y for y in (anio, anio - 1, anio + 1) if y in disponibles]
        T = {}
        for y in cand:
            t = pq.read_table(os.path.join(eq_dir, f"{y}.parquet"), columns=["origen", "destino", "peso", "clase"]).to_pydict()
            T[y] = t
        cobertura = {y: len(set(F) & set(T[y]["origen"])) for y in cand}
        y = max(cand, key=lambda y: (cobertura[y], y == anio))
        t = T[y]
        pv = pesos_elegidos(y)       # secciones divididas: reparto por viviendas del Catastro
        pesos = collections.defaultdict(list)
        for o, dd, w, c in zip(t["origen"], t["destino"], t["peso"], t["clase"]):
            pesos[o].append((dd, pv.get((o, dd), float(w)), c in EXACTAS))
        con_viv = len({o for o, _ in pv} & set(F))
        out = collections.defaultdict(lambda: collections.Counter())
        exact_c = collections.Counter()
        directas, perdidas = [], collections.defaultdict(collections.Counter)
        for k, x in F.items():
            if k in pesos:
                ps = pesos[k]
            elif k in malla:
                ps = [(k, 1.0, True)]
                directas.append(k)
            else:
                p = perdidas[k[:2]]
                p["secciones"] += 1
                for v in VARS:
                    p[v] += x[v]
                continue
            tot = sum(w for _, w, _ in ps)
            for dd, w, ex in ps:
                w = w / tot
                for v in VARS:
                    out[dd][v] += x[v] * w
                if ex:
                    exact_c[dd] += x["c"] * w
        for dd in sorted(out):
            cols["cusec"].append(dd)
            cols["eleccion"].append(clave)
            o = out[dd]
            cols["exacta"].append(round(exact_c[dd] / o["c"], 4) if o["c"] else None)
            for v in VARS:
                cols[v].append(round(o[v], 3))

        # comprobaciones de conservación
        orig = collections.Counter()
        for x in F.values():
            orig.update({v: x[v] for v in VARS})
        lost = collections.Counter()
        for p in perdidas.values():
            lost.update({v: p[v] for v in VARS if v != "secciones"})
        proj = collections.Counter()
        for o in out.values():
            proj.update(o)
        dif = max(abs(proj[v] + lost[v] - orig[v]) for v in VARS)
        chk(f"{clave}: se conserva cada total (proyectado + fuera = origen)", dif < 1, f"máx. {dif:.4f}")
        pct_c = lost["c"] / orig["c"] * 100 if orig["c"] else 0
        chk(f"{clave}: censo que queda fuera de la malla < 0,5 %", pct_c < 0.5, f"{pct_c:.3f} %")
        # por municipio, cuando la sección no cambia de municipio y el municipio existe en la malla
        mun_o, mun_p = collections.Counter(), collections.Counter()
        mun_cambia = {o for o in F if o in pesos and any(dd[:5] != o[:5] for dd, _, _ in pesos[o])}
        for k, x in F.items():
            if (k in pesos or k in malla) and k not in mun_cambia:
                mun_o[k[:5]] += x["v"]
        for k, x in F.items():
            if k in mun_cambia:
                continue
            for dd, w, _ in (pesos.get(k) or ([(k, 1.0, True)] if k in malla else [])):
                mun_p[dd[:5]] += x["v"] * w / sum(ww for _, ww, _ in (pesos.get(k) or [(k, 1.0, True)]))
        mdif = max((abs(mun_p[m] - v) for m, v in mun_o.items()), default=0)
        chk(f"{clave}: votantes de cada municipio conservados", mdif < 0.01, f"máx. {mdif:.5f}")
        nac = {v: orig[v] for v in VARS}
        resumen.append({
            "eleccion": clave, "fecha": D["fecha"], "cartografia": y, "cobertura_por_anio": cobertura,
            "secciones": len(F), "secciones_malla_con_datos": len(out), "directas_por_codigo": len(directas),
            "ejemplos_directas": directas[:10],
            "fuera": {"secciones": sum(p["secciones"] for p in perdidas.values()), "censo": lost["c"], "votantes": lost["v"],
                      "pct_censo": round(pct_c, 3), "por_provincia": {p: dict(c) for p, c in sorted(perdidas.items())}},
            "origen": nac, "participacion_pct": round(orig["v"] / orig["c"] * 100, 2),
            "pct_bloques": {b: round(orig[b] / (orig["v"] - orig["n"]) * 100, 2) for b in BLOQUES},
            "repartidas_por_viviendas": con_viv,
            "exacta_media": round(sum(exact_c.values()) / proj["c"], 4) if proj["c"] else None,
            "fuente": D["fuente"],
        })

    # secciones de la malla con datos en todas las elecciones y con la parte exacta
    por_sec = collections.defaultdict(dict)
    for cu, el, ex in zip(cols["cusec"], cols["eleccion"], cols["exacta"]):
        por_sec[cu][el] = ex
    n_el = len(resumen)
    completas = [cu for cu, e in por_sec.items() if len(e) == n_el]
    exactas = [cu for cu in completas if all((x or 0) >= 0.999 for x in por_sec[cu].values())]
    chk("Secciones de la malla con datos en todas las elecciones ≥ 99 %", len(completas) >= 0.99 * len(malla),
        f"{len(completas)} de {len(malla)}")
    tab = pa.table({"cusec": pa.array(cols["cusec"], pa.string()),
                    "eleccion": pa.array(cols["eleccion"], pa.dictionary(pa.int8(), pa.string())),
                    "exacta": pa.array(cols["exacta"], pa.float32()),
                    **{v: pa.array(cols[v], pa.float32()) for v in VARS}})
    os.makedirs(ESP, exist_ok=True)
    pq.write_table(tab, os.path.join(ESP, "serie_congreso.parquet"), compression="zstd", compression_level=19)
    res = {"formato": 1, "generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
           "malla": a.malla, "secciones_malla": len(malla), "bloques": BLOQUES, "elecciones": resumen,
           "secciones_completas": len(completas), "secciones_exactas_en_todas": len(exactas),
           "comprobaciones": checks}
    with open(os.path.join(ESP, "serie_congreso.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    for c in checks:
        print(("ok    " if c["ok"] else "FALLO ") + c["nombre"] + " · " + c["detalle"])
    for r in resumen:
        print(r["eleccion"], "cartografía", r["cartografia"], "· fuera", r["fuera"]["secciones"], "secc.",
              f"{r['fuera']['pct_censo']} % censo · directas {r['directas_por_codigo']} · exacta {r['exacta_media']}")
    print(f"{len(completas)} secciones con las {n_el} elecciones; {len(exactas)} sin reparto por superficie en ninguna")
    return 1 if any(c["obligatoria"] and not c["ok"] for c in checks) else 0


if __name__ == "__main__":
    sys.exit(main())
