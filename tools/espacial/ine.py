"""Día 3: indicadores del INE por sección (ADRH, 2015-2024) llevados a la malla común de 2026.

    python tools/espacial/ine.py descargar [--datos .espacial]   # API JSON del INE, una vez al año
    python tools/espacial/ine.py proyectar [--datos .espacial]

Fuente: Atlas de Distribución de Renta de los Hogares (ADRH, operación 353 del INE), tablas
«Indicadores de renta media y mediana» e «Indicadores demográficos» de cada provincia, con todos los
años publicados (servicios.ine.es/wstempus, sin credenciales; las mismas funciones que
tools/build_ine_data.py). La descarga queda en DIR/ine/adrh.json (fuera de git).

Proyección: cada año del ADRH usa la cartografía del INE con la que mejor casan sus códigos (el año o
el siguiente) y se reparte con las equivalencias del día 1:

* población: se reparte como los votos (variable de stock);
* hogares (población / tamaño medio): igual;
* medias y porcentajes por persona (renta por persona, edad media, % menores de 18, % de 65 y más,
  % española): media ponderada por la población que llega a cada sección de la malla;
* medias y porcentajes por hogar (renta por hogar, % unipersonales): ponderada por hogares;
  tamaño del hogar = población / hogares;
* mediana de la renta por unidad de consumo: no se puede agregar; se da la media de las medianas
  ponderada por población (marcada como aproximada en el resumen).

Si una sección de origen no tiene un indicador (el INE no publica los valores con pocos casos), solo
cuentan las que lo tienen y «cobertura» dice qué parte de la población de destino lo aporta.

Salida: elecciones/data/espacial/ine_malla.parquet (una fila por sección de la malla y año) e
ine_malla.json (comprobaciones, cartografía usada, cobertura y medias nacionales por año).
"""

import argparse
import collections
import datetime as dt
import glob
import json
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "tools"))
from descargar import datos_dir  # noqa: E402
from edificios import pesos_elegidos  # noqa: E402

ESP = os.path.join(ROOT, "elecciones", "data", "espacial")
POR_PERSONA = ["renta_persona", "edad_media", "pct_menores18", "pct_65mas", "pct_espanola", "renta_mediana_uc"]
POR_HOGAR = ["renta_hogar", "pct_unipersonales"]
INDICADORES = ["poblacion", "tam_hogar"] + POR_PERSONA + POR_HOGAR


def _series(client, B, tabla, v):
    """Series de un indicador con todos los años, o None si el INE se niega por volumen."""
    r = B.get(client, f"DATOS_TABLA/{tabla}", tip="AM", tv=f"{v['FK_Variable']}:{v['Id']}", nult=20)
    time.sleep(0.2)
    if isinstance(r, list):
        return r
    print("  aviso:", tabla, v["Nombre"], r, flush=True)
    return None


def descargar(d):
    """Descarga reanudable: cada tabla se guarda en DIR/ine/tablas/<id>.json y no se repite."""
    import httpx
    import build_ine_data as B
    cache = os.path.join(d, "ine", "tablas")
    os.makedirs(cache, exist_ok=True)
    out = collections.defaultdict(lambda: collections.defaultdict(dict))   # indicador → código → {año: valor}
    tablas, omitidas = [], []
    with httpx.Client(timeout=300, headers={"User-Agent": "resultadoselectoralesendirecto/1.0"}) as client:
        for t in B.get(client, f"TABLAS_OPERACION/{B.OPERATION}"):
            names = B.TABLES.get(t["Nombre"])
            if not names:
                continue
            fp = os.path.join(cache, f"{t['Id']}.json")
            if os.path.exists(fp):
                with open(fp, encoding="utf-8") as f:
                    part = json.load(f)
            else:
                groups = B.get(client, f"GRUPOS_TABLA/{t['Id']}")
                values = [v for g in groups for v in B.get(client, f"VALORES_GRUPOSTABLA/{t['Id']}/{g['Id']}")
                          if v.get("Nombre") in names]
                part = {}
                for v in values:
                    series = _series(client, B, t["Id"], v)
                    if series is None:      # la tabla nacional (todas las provincias) supera el límite de la API;
                        part = {"_omitida": "volumen"}     # sus datos son los mismos que los de las provinciales
                        break
                    for s in series:
                        meta = s.get("MetaData") or []
                        code, key = B.unit_code(meta), B.indicator(meta, names)
                        if not code or not key or not B.is_base(meta):        # secciones y municipios
                            continue
                        for o in s.get("Data") or []:
                            if o.get("Valor") is not None and o.get("Anyo"):
                                part.setdefault(key, {}).setdefault(code, {})[str(o["Anyo"])] = o["Valor"]
                with open(fp + ".tmp", "w", encoding="utf-8") as f:
                    json.dump(part, f, separators=(",", ":"))
                os.replace(fp + ".tmp", fp)
                n = 0 if "_omitida" in part else sum(len(ys) for cs in part.values() for ys in cs.values())
                print(f"tabla {t['Id']:>6} {t['Nombre'][:40]:40} {n:>7} valores", flush=True)
            if "_omitida" in part:
                omitidas.append(t["Id"])
                continue
            for key, cs in part.items():
                for code, ys in cs.items():
                    for y, val in ys.items():
                        out[key][code][int(y)] = val
            tablas.append(t["Id"])
    res = {"fuente": "INE · Atlas de Distribución de Renta de los Hogares (ADRH), operación 353",
           "descargado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "tablas": sorted(tablas),
           "omitidas_por_volumen": sorted(omitidas),
           "indicadores": {k: {c: {str(y): v for y, v in sorted(ys.items())} for c, ys in cs.items()} for k, cs in out.items()}}
    with open(os.path.join(d, "ine", "adrh.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, separators=(",", ":"))
    print(len(tablas), "tablas,", len(omitidas), "omitidas;", {k: len(v) for k, v in out.items()})


def proyectar(d, malla=2026):
    import pyarrow as pa
    import pyarrow.parquet as pq
    with open(os.path.join(d, "ine", "adrh.json"), encoding="utf-8") as f:
        A = json.load(f)
    I = A["indicadores"]
    anios = sorted({int(y) for cs in I.values() for ys in cs.values() for y in ys})
    eq_dir = os.path.join(ESP, "equivalencias")
    disp = sorted(int(os.path.basename(f)[:4]) for f in glob.glob(os.path.join(eq_dir, "*.parquet")))
    mset = set(pq.read_table(os.path.join(d, "geom", f"{malla}.parquet"), columns=["cusec"])["cusec"].to_pylist())
    checks, resumen = [], []
    cols = {k: [] for k in ["cusec", "anio", "cartografia"] + INDICADORES + ["hogares", "cobertura_renta"]}

    def chk(nombre, ok, detalle="", obligatoria=True):
        checks.append({"nombre": nombre, "ok": bool(ok), "detalle": detalle, "obligatoria": obligatoria})

    T = {}
    for y in anios:
        todo = {k: {c: ys[str(y)] for c, ys in I[k].items() if str(y) in ys} for k in INDICADORES if k in I}
        val = {k: {c: v for c, v in cs.items() if len(c) == 10} for k, cs in todo.items()}
        mun = {k: {c: v for c, v in cs.items() if len(c) == 5} for k, cs in todo.items()}
        codes = set(val.get("poblacion", {}))
        cand = [x for x in (y + 1, y, y + 2) if x in disp]
        for x in cand:
            if x not in T:
                t = pq.read_table(os.path.join(eq_dir, f"{x}.parquet"), columns=["origen", "destino", "peso"]).to_pydict()
                pv = pesos_elegidos(x)       # secciones divididas: reparto por viviendas del Catastro
                p = collections.defaultdict(list)
                for o, dd, w in zip(t["origen"], t["destino"], t["peso"]):
                    p[o].append((dd, pv.get((o, dd), float(w))))
                T[x] = p
        cob = {x: len(codes & set(T[x])) for x in cand}
        x = max(cand, key=lambda x: (cob[x], -abs(x - y - 1)))
        P = T[x]
        # Hasta 2019 el INE solo publica el dato municipal de los municipios de una sola sección: se le da a esa sección.
        secs_mun = collections.defaultdict(list)
        for c in P:
            secs_mun[c[:5]].append(c)
        con = {c[:5] for c in codes}
        rell = 0
        for m, pm in mun.get("poblacion", {}).items():
            if m not in con and len(secs_mun.get(m, ())) == 1:
                c = secs_mun[m][0]
                for k in val:
                    if m in mun.get(k, {}):
                        val[k][c] = mun[k][m]
                rell += 1
        codes = set(val.get("poblacion", {}))
        pob = val["poblacion"]
        hog = {c: pob[c] / val["tam_hogar"][c] for c in pob if val.get("tam_hogar", {}).get(c)}
        acc = collections.defaultdict(collections.Counter)
        fuera = collections.Counter()
        for c, p in pob.items():
            ps = P.get(c) or ([(c, 1.0)] if c in mset else None)
            if not ps:
                fuera["secciones"] += 1
                fuera["poblacion"] += p
                continue
            h = hog.get(c)
            for dd, w in ps:
                a = acc[dd]
                a["poblacion"] += p * w
                if h is not None:
                    a["hogares"] += h * w
                for k in POR_PERSONA:
                    v = val.get(k, {}).get(c)
                    if v is not None:
                        a[k + "·num"] += v * p * w
                        a[k + "·den"] += p * w
                for k in POR_HOGAR:
                    v = val.get(k, {}).get(c)
                    if v is not None and h is not None:
                        a[k + "·num"] += v * h * w
                        a[k + "·den"] += h * w
        provs = {c[:2] for c in pob}
        chk(f"ADRH {y}: las 52 provincias tienen población", len(provs) == 52, f"{len(provs)} provincias")
        tot_o = sum(pob.values())
        tot_p = sum(a["poblacion"] for a in acc.values())
        chk(f"ADRH {y}: población conservada (malla + fuera = origen)", abs(tot_p + fuera["poblacion"] - tot_o) < 1,
            f"{tot_o:,.0f} = {tot_p:,.1f} + {fuera['poblacion']:,.0f}")
        chk(f"ADRH {y}: población fuera de la malla < 0,5 %", fuera["poblacion"] < 0.005 * tot_o,
            f"{fuera['secciones']} secciones, {fuera['poblacion'] / tot_o * 100:.3f} %")
        # medias nacionales antes y después (deben coincidir: la media ponderada se conserva)
        nac = {}
        for k in POR_PERSONA + POR_HOGAR:
            w_o = pob if k in POR_PERSONA else hog
            o_num = sum(val[k][c] * w_o[c] for c in val.get(k, {}) if c in w_o and (P.get(c) or c in mset))
            o_den = sum(w_o[c] for c in val.get(k, {}) if c in w_o and (P.get(c) or c in mset))
            p_num = sum(a[k + "·num"] for a in acc.values())
            p_den = sum(a[k + "·den"] for a in acc.values())
            if o_den and p_den:
                nac[k] = round(p_num / p_den, 2)
                rel = abs(p_num / p_den - o_num / o_den) / (o_num / o_den)
                chk(f"ADRH {y}: media nacional de {k} conservada", rel < 1e-6, f"{o_num / o_den:.3f} → {p_num / p_den:.3f}")
        for dd in sorted(acc):
            a = acc[dd]
            cols["cusec"].append(dd)
            cols["anio"].append(y)
            cols["cartografia"].append(x)
            cols["poblacion"].append(round(a["poblacion"], 2))
            cols["hogares"].append(round(a["hogares"], 2) if a["hogares"] else None)
            cols["tam_hogar"].append(round(a["poblacion"] / a["hogares"], 3) if a["hogares"] else None)
            for k in POR_PERSONA + POR_HOGAR:
                cols[k].append(round(a[k + "·num"] / a[k + "·den"], 2) if a[k + "·den"] else None)
            cols["cobertura_renta"].append(round(a["renta_persona·den"] / a["poblacion"], 4) if a["poblacion"] else None)
        sin_renta = sum(1 for a in acc.values() if not a["renta_persona·den"])
        resumen.append({"anio": y, "cartografia": x, "repartidas_por_viviendas": len({o for o, _ in pesos_elegidos(x)} & set(pob)), "cobertura_codigos": cob, "secciones_origen": len(codes), "rellenadas_con_municipio": rell,
                        "secciones_malla": len(acc), "malla_sin_datos": len(mset - set(acc)), "malla_sin_renta": sin_renta,
                        "poblacion": round(tot_o), "fuera": dict(fuera), "medias": nac})
        print(y, "cartografía", x, "· secciones", len(codes), "→", len(acc), "· fuera", dict(fuera), "· sin renta", sin_renta, "· rellenadas", rell, flush=True)
    tab = pa.table({"cusec": pa.array(cols["cusec"], pa.string()), "anio": pa.array(cols["anio"], pa.int16()),
                    "cartografia": pa.array(cols["cartografia"], pa.int16()),
                    **{k: pa.array(cols[k], pa.float32()) for k in INDICADORES + ["hogares", "cobertura_renta"]}})
    pq.write_table(tab, os.path.join(ESP, "ine_malla.parquet"), compression="zstd", compression_level=19)
    res = {"formato": 1, "generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "malla": malla,
           "fuente": A["fuente"], "descargado": A["descargado"], "anios": resumen,
           "aproximados": ["renta_mediana_uc"], "comprobaciones": checks}
    with open(os.path.join(ESP, "ine_malla.json"), "w", encoding="utf-8") as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    fallos = [c for c in checks if not c["ok"]]
    for c in fallos:
        print(("FALLO " if c["obligatoria"] else "aviso ") + c["nombre"] + " · " + c["detalle"])
    print(f"{len(checks) - len(fallos)} de {len(checks)} comprobaciones correctas")
    return 1 if any(c["obligatoria"] for c in fallos) else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("paso", choices=["descargar", "proyectar"])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    if a.paso == "descargar":
        descargar(d)
        return 0
    return proyectar(d, a.malla)


if __name__ == "__main__":
    sys.exit(main())
