"""Día 4: edificios del Catastro en la malla: variables por sección, pesos por viviendas y validación.

    python tools/espacial/edificios.py preparar [--datos .espacial]   # CSV del Catastro → edificios.parquet
    python tools/espacial/edificios.py variables [--malla 2026]       # variables de edificación por sección
    python tools/espacial/edificios.py pesos                          # pesos por viviendas de cada año
    python tools/espacial/edificios.py validar                        # superficie frente a viviendas
    python tools/espacial/edificios.py todo

Entrada: DIR/catastro/catastro_edificios_PP.csv.gz (Catastro estatal con catastro_edificios.py y forales
con catastro_foral.py). Se procesa lo que haya: las provincias sin fichero quedan fuera y se dicen.

* preparar: lleva cada edificio a EPSG:3035 (la proyección de la malla), normaliza el uso (residencial,
  agrario, industrial, oficinas, comercio, servicios públicos, auxiliar, otros) y, si un edificio
  residencial no trae viviendas (en Bizkaia, unos 20.000), las estima con su superficie (huella × plantas)
  y los m² por vivienda de los edificios residenciales de su provincia que sí las traen; quedan marcadas.
  Los edificios en ruina no cuentan viviendas.
* variables: por sección de la malla, edificios, edificios residenciales, viviendas (y cuántas son
  estimadas), año medio de las viviendas, % de viviendas anteriores a 1980 y desde 2000, plantas medias
  (solo forales) y peso del uso residencial en la huella edificada. Es información nueva: no cambia nada
  de lo que ya hay en la malla.
* pesos: solo para las secciones de origen que se reparten entre varias de la malla (divididas o
  redibujadas): el peso de cada trozo pasa a ser sus viviendas entre las de la sección de origen,
  contando solo los edificios construidos hasta el año de esa cartografía. Si el origen no tiene
  viviendas, se queda el de superficie. Las secciones que coinciden no se tocan: su peso es 1.
* validar: en las secciones divididas (cada hija recibe solo de una madre), compara el reparto previsto
  por superficie y por viviendas con el reparto real de la población del INE (ADRH) en la malla.

Salida: DIR/catastro/edificios.parquet (fuera de git); elecciones/data/espacial/catastro_malla.parquet,
pesos_viviendas/AAAA.parquet y catastro.json (resumen, cobertura y validación).
"""

import argparse
import collections
import csv
import datetime as dt
import glob
import gzip
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from descargar import datos_dir  # noqa: E402

ESP = os.path.join(ROOT, "elecciones", "data", "espacial")
USOS = {"residential": "residencial", "individualresidence": "residencial", "collectiveresidence": "residencial",
        "residentialspecial": "residencial", "agriculture": "agrario", "industrial": "industrial",
        "office": "oficinas", "retail": "comercio", "trade": "comercio", "commerceandservices": "comercio",
        "publicservices": "servicios", "ancillary": "auxiliar"}
CATEGORIAS = ["residencial", "agrario", "industrial", "oficinas", "comercio", "servicios", "auxiliar", "otros",
              "desconocido"]
FORALES = {"01", "20", "31", "48"}


def uso_normal(u):
    u = (u or "").strip()
    if not u:
        return "desconocido"
    clave = u.split("_", 1)[1] if u[:1].isdigit() and "_" in u else u     # «1_residential», «4_1_office»
    clave = clave.split("_")[-1].lower()
    return USOS.get(clave, "otros")


def _f(s, tipo=float):
    try:
        return tipo(s)
    except (TypeError, ValueError):
        return None


# ------------------------------------------------------------------ preparar

def preparar(d, malla=2026):
    """Lee los CSV provincia a provincia (12,5 millones de edificios en total), los lleva a EPSG:3035 y
    asigna cada uno a su sección de la malla por su posición (el código de provincia del Catastro no
    siempre es el del INE: sus gerencias 53 a 56 son partes de otras provincias)."""
    import pyarrow as pa
    import pyarrow.parquet as pq
    import shapely
    from pyproj import Transformer
    import geometrias
    ficheros = sorted(glob.glob(os.path.join(d, "catastro", "catastro_edificios_[0-9][0-9].csv.gz")))
    if not ficheros:
        sys.exit("No hay ficheros catastro_edificios_PP.csv.gz en " + os.path.join(d, "catastro"))
    cus_m, _, geo_m, _ = geometrias.cargar(malla, d)
    tree = shapely.STRtree(geo_m)
    trans, resumen, partes = {}, {}, []
    for fp in ficheros:
        fich = os.path.basename(fp)[19:21]
        with gzip.open(fp, "rt", encoding="utf-8", newline="") as f:
            filas = list(csv.DictReader(f))
        uso = [uso_normal(r.get("uso")) for r in filas]
        viv = [_f(r.get("viviendas"), int) for r in filas]
        hu = np.array([_f(r.get("huella_m2")) or 0.0 for r in filas])
        pl = np.array([_f(r.get("plantas"), int) or 0 for r in filas])
        sup = np.array([_f(r.get("sup_construida_m2")) or 0.0 for r in filas])
        # superficie construida: la oficial (Catastro estatal) o huella × plantas (forales)
        sc = np.where(sup > 0, sup, hu * np.maximum(pl, 1) * (pl > 0))
        res_ok = [i for i in range(len(filas)) if uso[i] == "residencial" and viv[i] and sc[i] > 0]
        m2_viv = float(np.median([sc[i] / viv[i] for i in res_ok])) if res_ok else None
        n_est = n_sin = 0
        for i in range(len(filas)):
            if viv[i] is None and uso[i] == "residencial":
                base = sc[i] if sc[i] > 0 else hu[i]
                if base > 0 and m2_viv:
                    viv[i] = -max(1, round(base / m2_viv))      # negativo = estimada (se marca abajo)
                    n_est += 1
                else:
                    n_sin += 1
            if (filas[i].get("estado") or "").lower() == "ruin":
                viv[i] = 0
        est = np.array([v is not None and v < 0 for v in viv])
        viv = np.array([abs(v) if v is not None else 0 for v in viv], dtype=np.int32)
        xy = np.full((len(filas), 2), np.nan)
        epsg = np.array([_f(r.get("epsg"), int) or 0 for r in filas])
        xs = np.array([_f(r.get("x")) if r.get("x") else np.nan for r in filas], dtype=float)
        ys = np.array([_f(r.get("y")) if r.get("y") else np.nan for r in filas], dtype=float)
        for e in set(epsg.tolist()) - {0}:
            k = epsg == e
            if e not in trans:
                trans[e] = Transformer.from_crs(e, 3035, always_xy=True)
            xy[k, 0], xy[k, 1] = trans[e].transform(xs[k], ys[k])
        ok = ~np.isnan(xy[:, 0])
        cus = np.full(len(filas), "", dtype=object)
        if ok.any():
            i_pt, i_g = tree.query(shapely.points(xy[ok, 0], xy[ok, 1]), predicate="within")
            idx = np.flatnonzero(ok)
            cus[idx[i_pt]] = cus_m[i_g]
        anio = np.array([_f(r.get("anio_construccion"), int) or 0 for r in filas], dtype=np.int16)
        partes.append(pa.table({
            "fichero": pa.array([fich] * len(filas), pa.string()).dictionary_encode(),
            "cusec": pa.array(cus.tolist(), pa.string()), "x": pa.array(xy[:, 0]), "y": pa.array(xy[:, 1]),
            "uso": pa.array(uso, pa.string()).dictionary_encode(), "viviendas": pa.array(viv),
            "viv_estimadas": pa.array(est), "anio": pa.array(anio), "huella_m2": pa.array(hu.astype(np.float32)),
            "plantas": pa.array(pl.astype(np.int16))}))
        provs_ine = collections.Counter(c[:2] for c in cus if c)
        resumen[fich] = {"edificios": len(filas), "viviendas": int(viv.sum()), "viviendas_estimadas": int(viv[est].sum()),
                         "edificios_estimados": n_est, "residenciales_sin_viviendas": n_sin,
                         "m2_por_vivienda": round(m2_viv, 1) if m2_viv else None,
                         "fuera_de_la_malla": int((cus == "").sum()), "sin_anio": int((anio == 0).sum()),
                         "provincias_ine": dict(provs_ine.most_common(3)), "foral": fich in FORALES}
        print(fich, {k: v for k, v in resumen[fich].items() if k != "foral"}, flush=True)
        del filas
    t = pa.concat_tables(partes)
    pq.write_table(t, os.path.join(d, "catastro", "edificios.parquet"), compression="zstd")
    with open(os.path.join(d, "catastro", "edificios.json"), "w", encoding="utf-8") as f:
        json.dump({"generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(), "malla": malla,
                   "ficheros": resumen}, f, ensure_ascii=False, indent=1)
    _guardar_resumen("ficheros", resumen)
    return 0


def cargar_edificios(d, columnas=("cusec", "x", "y", "viviendas", "anio")):
    import pyarrow.parquet as pq
    t = pq.read_table(os.path.join(d, "catastro", "edificios.parquet"), columns=list(columnas))
    return {k: t[k].to_numpy(zero_copy_only=False) for k in columnas}


def asignar(xs, ys, geoms):
    """Índice de la geometría que contiene cada punto (-1 si ninguna)."""
    import shapely
    out = np.full(len(xs), -1, dtype=np.int64)
    ok = ~(np.isnan(xs) | np.isnan(ys))
    pts = shapely.points(xs[ok], ys[ok])
    tree = shapely.STRtree(geoms)
    i_pt, i_g = tree.query(pts, predicate="within")
    idx = np.flatnonzero(ok)
    out[idx[i_pt]] = i_g          # un punto en el borde de dos secciones se queda con la última
    return out


def _resumen_path():
    return os.path.join(ESP, "catastro.json")


def _leer_resumen():
    try:
        with open(_resumen_path(), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _guardar_resumen(parte, valor):
    r = _leer_resumen()
    r[parte] = valor
    r["generado"] = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    r["fuente"] = ("Dirección General del Catastro (INSPIRE) y catastros forales de Álava, Gipuzkoa, Navarra "
                   "y Bizkaia")
    with open(_resumen_path(), "w", encoding="utf-8") as f:
        json.dump(r, f, ensure_ascii=False, indent=1)


# ------------------------------------------------------------------ variables

def variables(d, malla=2026):
    import pandas as pd
    import pyarrow.parquet as pq
    import geometrias
    E = pq.read_table(os.path.join(d, "catastro", "edificios.parquet"),
                      columns=["cusec", "uso", "viviendas", "viv_estimadas", "anio", "huella_m2", "plantas"]).to_pandas()
    E["uso"] = E["uso"].astype(str)
    E = E[E["cusec"] != ""]
    cusec = geometrias.cargar(malla, d)[0]
    provs = sorted(set(E["cusec"].str[:2]))
    res = E["uso"] == "residencial"
    E["res"] = res.astype(int)
    E["huella_res"] = E["huella_m2"] * res
    E["viv_est"] = E["viviendas"] * E["viv_estimadas"]
    con = (E["viviendas"] > 0) & (E["anio"] > 0)
    E["viv_con_anio"] = E["viviendas"] * con
    E["suma_anio"] = E["viviendas"] * E["anio"].astype(float) * con
    E["antes_1980"] = E["viviendas"] * (con & (E["anio"] < 1980))
    E["desde_2000"] = E["viviendas"] * (con & (E["anio"] >= 2000))
    E["con_plantas"] = (E["plantas"] > 0).astype(int)
    E["uno"] = 1
    g = E.groupby("cusec").agg(edificios=("uno", "sum"), edificios_residenciales=("res", "sum"),
                               viviendas=("viviendas", "sum"), viviendas_estimadas=("viv_est", "sum"),
                               viv_con_anio=("viv_con_anio", "sum"), suma_anio=("suma_anio", "sum"),
                               antes=("antes_1980", "sum"), desde=("desde_2000", "sum"),
                               con_plantas=("con_plantas", "sum"), suma_plantas=("plantas", "sum"),
                               huella=("huella_m2", "sum"), huella_res=("huella_res", "sum"))
    todas = pd.DataFrame(index=pd.Index(sorted(c for c in cusec if c[:2] in provs), name="cusec"))
    g = todas.join(g).fillna(0)
    out = pd.DataFrame({"cusec": g.index})
    for k in ("edificios", "edificios_residenciales", "viviendas", "viviendas_estimadas"):
        out[k] = g[k].to_numpy().astype("int32")
    cv = g["viv_con_anio"].to_numpy()
    with np.errstate(invalid="ignore", divide="ignore"):
        out["anio_medio_viviendas"] = np.where(cv > 0, g["suma_anio"] / cv, np.nan).round(1).astype("float32")
        out["pct_viv_antes_1980"] = np.where(cv > 0, 100 * g["antes"] / cv, np.nan).round(2).astype("float32")
        out["pct_viv_desde_2000"] = np.where(cv > 0, 100 * g["desde"] / cv, np.nan).round(2).astype("float32")
        cp = g["con_plantas"].to_numpy()
        out["plantas_medias"] = np.where(cp > 0, g["suma_plantas"] / cp, np.nan).round(2).astype("float32")
        h = g["huella"].to_numpy()
        out["pct_huella_residencial"] = np.where(h > 0, 100 * g["huella_res"] / h, np.nan).round(2).astype("float32")
    out.to_parquet(os.path.join(ESP, "catastro_malla.parquet"), compression="zstd", index=False)
    pp = out.assign(prov=out["cusec"].str[:2]).groupby("prov").agg(
        secciones=("cusec", "size"), viviendas=("viviendas", "sum"),
        viviendas_estimadas=("viviendas_estimadas", "sum"), sin_viviendas=("viviendas", lambda v: int((v == 0).sum())))
    resumen = {"malla": malla, "provincias": provs, "secciones": int(len(out)),
               "secciones_sin_viviendas": int((out["viviendas"] == 0).sum()),
               "viviendas": int(out["viviendas"].sum()),
               "por_provincia": {p: {k: int(v) for k, v in q.items()} for p, q in pp.to_dict("index").items()}}
    _guardar_resumen("variables", resumen)
    print({k: v for k, v in resumen.items() if k != "por_provincia"})
    return 0


# ------------------------------------------------------------------ pesos

def pesos(d, malla=2026):
    import pyarrow as pa
    import pyarrow.parquet as pq
    import geometrias
    E = cargar_edificios(d)
    import pandas as pd
    dest_e = E["cusec"]
    cod_e, uniq = pd.factorize(dest_e)          # códigos enteros: np.isin sobre 12 M textos es muy lento
    uniq = np.asarray(uniq, dtype=object)
    provs = sorted({c[:2] for c in uniq if c})
    os.makedirs(os.path.join(ESP, "pesos_viviendas"), exist_ok=True)
    resumen = []
    for fp in sorted(glob.glob(os.path.join(ESP, "equivalencias", "*.parquet"))):
        anio = int(os.path.basename(fp)[:4])
        eq = pq.read_table(fp, columns=["origen", "destino", "peso"]).to_pydict()
        P = collections.defaultdict(dict)
        for o, dd, w in zip(eq["origen"], eq["destino"], eq["peso"]):
            if o[:2] in provs:
                P[o][dd] = float(w)
        multi = {o for o, ds in P.items() if len(ds) > 1}
        if not multi:
            continue
        cus_o, _, geo_o, _ = geometrias.cargar(anio, d)
        selo = np.flatnonzero(np.isin(cus_o, sorted(multi)))
        construido = (E["anio"] <= anio) | (E["anio"] == 0)
        destinos = np.array(sorted({dd for o in multi for dd in P[o]}), dtype=object)
        en_destino = np.isin(uniq, destinos)[cod_e] & (cod_e >= 0)
        idx = np.flatnonzero(construido & (E["viviendas"] > 0) & en_destino)
        ao = asignar(E["x"][idx], E["y"][idx], geo_o[selo])
        viv = collections.defaultdict(collections.Counter)
        perdidas = 0
        for k, j in zip(idx, ao):
            if j < 0:
                continue
            o, dd = cus_o[selo[j]], dest_e[k]
            if dd in P[o]:
                viv[o][dd] += int(E["viviendas"][k])
            else:
                perdidas += int(E["viviendas"][k])      # cae en una astilla descartada por las equivalencias
        out = collections.defaultdict(list)
        sin = 0
        for o in sorted(multi):
            tot = sum(viv[o].values())
            if not tot:
                sin += 1
            for dd, w in sorted(P[o].items()):
                out["origen"].append(o)
                out["destino"].append(dd)
                out["peso_superficie"].append(w)
                out["peso_viviendas"].append(viv[o][dd] / tot if tot else w)
                out["viviendas"].append(int(viv[o][dd]))
                out["con_viviendas"].append(bool(tot))
        pq.write_table(pa.table({"origen": pa.array(out["origen"], pa.string()),
                                 "destino": pa.array(out["destino"], pa.string()),
                                 "peso_superficie": pa.array(out["peso_superficie"], pa.float32()),
                                 "peso_viviendas": pa.array(out["peso_viviendas"], pa.float32()),
                                 "viviendas": pa.array(out["viviendas"], pa.int32()),
                                 "con_viviendas": pa.array(out["con_viviendas"], pa.bool_())}),
                       os.path.join(ESP, "pesos_viviendas", f"{anio}.parquet"), compression="zstd")
        cambio = sum(abs(a - b) for a, b in zip(out["peso_viviendas"], out["peso_superficie"])) / 2
        resumen.append({"anio": anio, "origenes_repartidos": len(multi), "sin_viviendas": sin,
                        "viviendas_en_astillas": perdidas, "cambio_medio_pct": round(100 * cambio / len(multi), 2)})
        print(resumen[-1], flush=True)
    _guardar_resumen("pesos", {"provincias": provs, "anios": resumen})
    return 0


def pesos_elegidos(anio):
    """{(origen, destino): peso} con los pesos por viviendas del año `anio` si la validación los eligió
    (catastro.json → validacion.metodo_elegido == "viviendas"); {} en otro caso. Solo cubre secciones que se
    reparten entre varias de la malla: las que coinciden conservan su propio dato."""
    import pyarrow.parquet as pq
    try:
        with open(os.path.join(ESP, "catastro.json"), encoding="utf-8") as f:
            metodo = json.load(f).get("validacion", {}).get("metodo_elegido")
    except (OSError, ValueError):
        return {}
    fp = os.path.join(ESP, "pesos_viviendas", f"{anio}.parquet")
    if metodo != "viviendas" or not os.path.exists(fp):
        return {}
    t = pq.read_table(fp, columns=["origen", "destino", "peso_viviendas"]).to_pydict()
    return {(o, dd): float(w) for o, dd, w in zip(t["origen"], t["destino"], t["peso_viviendas"])}


# ------------------------------------------------------------------ validar

def _referencias(d):
    """{año ADRH: {sección: población}} solo con secciones que en la cartografía de ese año son idénticas a
    la malla (dato publicado por el INE para esa sección, sin ningún reparto: evita que la referencia
    venga ya repartida por superficie)."""
    import pyarrow.parquet as pq
    with open(os.path.join(d, "ine", "adrh.json"), encoding="utf-8") as f:
        pob = json.load(f)["indicadores"]["poblacion"]
    with open(os.path.join(ESP, "ine_malla.json"), encoding="utf-8") as f:
        carto = {a["anio"]: a["cartografia"] for a in json.load(f)["anios"]}
    out = {}
    for anio, c in sorted(carto.items()):
        fp = os.path.join(ESP, "equivalencias", f"{c}.parquet")
        if os.path.exists(fp):
            t = pq.read_table(fp, columns=["origen", "destino", "clase"]).to_pydict()
            n = collections.Counter(t["origen"])
            iguales = {o for o, dd, k in zip(t["origen"], t["destino"], t["clase"])
                       if o == dd and n[o] == 1 and k in ("identica", "retocada")}
        else:                                   # la propia malla
            iguales = None
        out[anio] = {cod: ys[str(anio)] for cod, ys in pob.items()
                     if len(cod) == 10 and str(anio) in ys and (iguales is None or cod in iguales)}
    return out


def validar(d, malla=2026):
    """Secciones divididas: ¿qué reparto acierta mejor la población real de las hijas?

    Para cada sección madre que se divide en hijas que solo reciben de ella, se toma el primer año del
    ADRH (desde el año anterior a la cartografía) en el que el INE publica la población de todas las
    hijas con los mismos límites que en la malla, y se compara su reparto real con el previsto."""
    import pyarrow.parquet as pq
    REF = _referencias(d)
    anios_ref = sorted(REF)
    res = []
    for fp in sorted(glob.glob(os.path.join(ESP, "pesos_viviendas", "*.parquet"))):
        anio = int(os.path.basename(fp)[:4])
        t = pq.read_table(fp).to_pydict()
        eq = pq.read_table(os.path.join(ESP, "equivalencias", f"{anio}.parquet"), columns=["origen", "destino"]).to_pydict()
        madres = collections.defaultdict(set)
        for o, dd in zip(eq["origen"], eq["destino"]):
            madres[dd].add(o)
        G = collections.defaultdict(list)
        for o, dd, ws, wv, cv in zip(t["origen"], t["destino"], t["peso_superficie"], t["peso_viviendas"], t["con_viviendas"]):
            G[o].append((dd, ws, wv, cv))
        err_s = err_v = peso = 0.0
        n = mejor = 0
        desfase = []
        for o, hijas in G.items():
            if not hijas[0][3] or not all(len(madres[dd]) == 1 for dd, *_ in hijas):
                continue
            r = next((a for a in anios_ref if a >= anio - 1 and all(REF[a].get(dd) for dd, *_ in hijas)), None)
            if r is None:
                continue
            pob = REF[r]
            tot = sum(pob[dd] for dd, *_ in hijas)
            es = sum(abs(ws - pob[dd] / tot) for dd, ws, _, _ in hijas) / 2
            ev = sum(abs(wv - pob[dd] / tot) for dd, _, wv, _ in hijas) / 2
            err_s += es * tot
            err_v += ev * tot
            peso += tot
            n += 1
            mejor += ev < es
            desfase.append(r - anio)
        if n:
            res.append({"anio": anio, "divisiones": n, "error_superficie_pct": round(100 * err_s / peso, 2),
                        "error_viviendas_pct": round(100 * err_v / peso, 2), "mejora_viviendas": mejor,
                        "desfase_medio_anios": round(sum(desfase) / n, 1)})
            print(res[-1], flush=True)
    n = sum(r["divisiones"] for r in res)
    tot_s = sum(r["error_superficie_pct"] * r["divisiones"] for r in res)
    tot_v = sum(r["error_viviendas_pct"] * r["divisiones"] for r in res)
    cerca = [r for r in res if r["desfase_medio_anios"] <= 2]
    nc = sum(r["divisiones"] for r in cerca)
    concl = {"anios": res, "divisiones": n,
             "error_superficie_pct": round(tot_s / n, 2) if n else None,
             "error_viviendas_pct": round(tot_v / n, 2) if n else None,
             "divisiones_cercanas": nc,
             "error_superficie_cercanas_pct": round(sum(r["error_superficie_pct"] * r["divisiones"] for r in cerca) / nc, 2) if nc else None,
             "error_viviendas_cercanas_pct": round(sum(r["error_viviendas_pct"] * r["divisiones"] for r in cerca) / nc, 2) if nc else None,
             "metodo_elegido": ("viviendas" if n and tot_v < tot_s else "superficie"),
             "nota": ("Error = parte de la población de la sección madre asignada a la hija equivocada, ponderada "
                      "por población. Referencia: población publicada por el INE (ADRH) para cada hija, sin reparto, "
                      "en el primer año disponible; «cercanas» son las divisiones con la referencia a 2 años o menos.")}
    _guardar_resumen("validacion", concl)
    print({k: v for k, v in concl.items() if k != "anios"})
    return 0


def contraste(d=None, malla=2026):
    """Viviendas del Catastro por provincia (secciones de la malla) frente al último censo de viviendas que
    publica la API del INE (tools/espacial/ine_censo2011_viviendas.json, con su fuente)."""
    import pyarrow.parquet as pq
    with open(os.path.join(HERE, "ine_censo2011_viviendas.json"), encoding="utf-8") as f:
        ref = json.load(f)
    t = pq.read_table(os.path.join(ESP, "catastro_malla.parquet"), columns=["cusec", "viviendas"]).to_pydict()
    cat = collections.Counter()
    for c, v in zip(t["cusec"], t["viviendas"]):
        cat[c[:2]] += int(v or 0)
    filas = []
    for p, r in sorted(ref["viviendas"].items()):
        filas.append({"provincia": p, "catastro": cat[p], "censo": r,
                      "ratio": round(cat[p] / r, 3) if r else None})
    tc, tr = sum(cat.values()), sum(ref["viviendas"].values())
    rs = sorted(f["ratio"] for f in filas if f["ratio"])
    res = {"periodo_censo": ref["periodo"], "fuente_censo": ref["fuente"], "catastro": tc, "censo": tr,
           "ratio": round(tc / tr, 3), "ratio_mediana": rs[len(rs) // 2] if rs else None,
           "fuera_de_rango": [f for f in filas if f["ratio"] is None or not 0.9 <= f["ratio"] <= 1.6],
           "provincias": filas,
           "nota": ("El censo de 2011 es el último con viviendas por provincia en la API del INE; el Catastro es de "
                    "2026, así que se espera algo más de viviendas (obra nueva y viviendas no censadas). Sirve para "
                    "detectar provincias con datos incompletos, no como cifra exacta.")}
    _guardar_resumen("contraste_censo", res)
    print("contraste:", tc, "frente a", tr, "ratio", res["ratio"], "fuera de rango:",
          [(f["provincia"], f["ratio"]) for f in res["fuera_de_rango"]])
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("paso", choices=["preparar", "variables", "pesos", "validar", "contraste", "todo"])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    pasos = ["preparar", "variables", "pesos", "validar", "contraste"] if a.paso == "todo" else [a.paso]
    for p in pasos:
        rc = globals()[p](d, a.malla)
        if rc:
            return rc
    return 0


if __name__ == "__main__":
    sys.exit(main())
