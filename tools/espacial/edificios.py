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

def preparar(d):
    import pyarrow as pa
    import pyarrow.parquet as pq
    from pyproj import Transformer
    ficheros = sorted(glob.glob(os.path.join(d, "catastro", "catastro_edificios_[0-9][0-9].csv.gz")))
    if not ficheros:
        sys.exit("No hay ficheros catastro_edificios_PP.csv.gz en " + os.path.join(d, "catastro"))
    cols = collections.defaultdict(list)
    resumen = {}
    trans = {}
    for fp in ficheros:
        prov = os.path.basename(fp)[19:21]
        filas = []
        with gzip.open(fp, "rt", encoding="utf-8", newline="") as f:
            for r in csv.DictReader(f):
                filas.append(r)
        # m² construidos por vivienda en los residenciales con dato (para estimar los que no lo traen)
        ratios = []
        for r in filas:
            v, h, pl = _f(r.get("viviendas"), int), _f(r.get("huella_m2")), _f(r.get("plantas"), int)
            if uso_normal(r.get("uso")) == "residencial" and v and h and pl:
                ratios.append(h * max(pl, 1) / v)
        m2_viv = float(np.median(ratios)) if ratios else None
        por_epsg = collections.defaultdict(list)
        for i, r in enumerate(filas):
            e = _f(r.get("epsg"), int)
            x, y = _f(r.get("x")), _f(r.get("y"))
            if e and x is not None and y is not None:
                por_epsg[e].append(i)
        xy = np.full((len(filas), 2), np.nan)
        for e, idx in por_epsg.items():
            if e not in trans:
                trans[e] = Transformer.from_crs(e, 3035, always_xy=True)
            xs = np.array([float(filas[i]["x"]) for i in idx])
            ys = np.array([float(filas[i]["y"]) for i in idx])
            tx, ty = trans[e].transform(xs, ys)
            xy[idx, 0], xy[idx, 1] = tx, ty
        n_est = n_sin = 0
        for i, r in enumerate(filas):
            uso = uso_normal(r.get("uso"))
            v = _f(r.get("viviendas"), int)
            est = False
            if v is None and uso == "residencial":
                h, pl = _f(r.get("huella_m2")), _f(r.get("plantas"), int)
                if h and m2_viv:
                    v = max(1, round(h * max(pl or 1, 1) / m2_viv))
                    est = True
                    n_est += 1
                else:
                    n_sin += 1
            if (r.get("estado") or "").lower() == "ruin":
                v = 0
            cols["prov"].append(prov)
            cols["ref"].append(r.get("ref") or "")
            cols["x"].append(xy[i, 0])
            cols["y"].append(xy[i, 1])
            cols["uso"].append(uso)
            cols["viviendas"].append(v if v is not None else 0)
            cols["viv_estimadas"].append(est)
            cols["anio"].append(_f(r.get("anio_construccion"), int) or 0)
            cols["huella_m2"].append(_f(r.get("huella_m2")) or 0.0)
            cols["plantas"].append(_f(r.get("plantas"), int) or 0)
        resumen[prov] = {"edificios": len(filas), "viviendas": int(sum(cols["viviendas"][-len(filas):])),
                         "viviendas_estimadas_edificios": n_est, "residenciales_sin_viviendas": n_sin,
                         "m2_por_vivienda": round(m2_viv, 1) if m2_viv else None,
                         "sin_coordenadas": int(np.isnan(xy[:, 0]).sum()),
                         "sin_anio": sum(1 for r in filas if not _f(r.get("anio_construccion"), int)),
                         "foral": prov in FORALES}
        print(prov, resumen[prov], flush=True)
    t = pa.table({"prov": pa.array(cols["prov"], pa.string()), "ref": pa.array(cols["ref"], pa.string()),
                  "x": pa.array(cols["x"], pa.float64()), "y": pa.array(cols["y"], pa.float64()),
                  "uso": pa.array(cols["uso"], pa.string()).dictionary_encode(),
                  "viviendas": pa.array(cols["viviendas"], pa.int32()),
                  "viv_estimadas": pa.array(cols["viv_estimadas"], pa.bool_()),
                  "anio": pa.array(cols["anio"], pa.int16()), "huella_m2": pa.array(cols["huella_m2"], pa.float32()),
                  "plantas": pa.array(cols["plantas"], pa.int16())})
    pq.write_table(t, os.path.join(d, "catastro", "edificios.parquet"), compression="zstd")
    with open(os.path.join(d, "catastro", "edificios.json"), "w", encoding="utf-8") as f:
        json.dump({"generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
                   "provincias": resumen}, f, ensure_ascii=False, indent=1)
    return 0


def cargar_edificios(d):
    import pyarrow.parquet as pq
    t = pq.read_table(os.path.join(d, "catastro", "edificios.parquet")).to_pydict()
    return {k: np.array(v) for k, v in t.items()}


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
    import pyarrow as pa
    import pyarrow.parquet as pq
    import geometrias
    E = cargar_edificios(d)
    cusec, _, geoms, _ = geometrias.cargar(malla, d)
    provs = sorted(set(E["prov"].tolist()))
    sel = np.isin(np.array([c[:2] for c in cusec]), provs)
    gi = np.flatnonzero(sel)
    a = asignar(E["x"], E["y"], geoms[gi])
    dest = np.where(a >= 0, gi[np.maximum(a, 0)], -1)
    fuera = collections.Counter(E["prov"][dest < 0].tolist())
    acc = collections.defaultdict(collections.Counter)
    for i in np.flatnonzero(dest >= 0):
        c = cusec[dest[i]]
        q = acc[c]
        u, v, an = E["uso"][i], int(E["viviendas"][i]), int(E["anio"][i])
        q["edificios"] += 1
        q["huella"] += float(E["huella_m2"][i])
        if u == "residencial":
            q["edificios_residenciales"] += 1
            q["huella_residencial"] += float(E["huella_m2"][i])
        q["viviendas"] += v
        if E["viv_estimadas"][i]:
            q["viviendas_estimadas"] += v
        if v and an:
            q["viv_con_anio"] += v
            q["suma_anio"] += v * an
            q["viv_antes_1980"] += v * (an < 1980)
            q["viv_desde_2000"] += v * (an >= 2000)
        if E["plantas"][i]:
            q["con_plantas"] += 1
            q["suma_plantas"] += int(E["plantas"][i])
    filas = collections.defaultdict(list)
    for c in sorted(set(cusec[gi].tolist())):
        q = acc.get(c, collections.Counter())
        filas["cusec"].append(c)
        filas["edificios"].append(int(q["edificios"]))
        filas["edificios_residenciales"].append(int(q["edificios_residenciales"]))
        filas["viviendas"].append(int(q["viviendas"]))
        filas["viviendas_estimadas"].append(int(q["viviendas_estimadas"]))
        cv = q["viv_con_anio"]
        filas["anio_medio_viviendas"].append(round(q["suma_anio"] / cv, 1) if cv else None)
        filas["pct_viv_antes_1980"].append(round(100 * q["viv_antes_1980"] / cv, 2) if cv else None)
        filas["pct_viv_desde_2000"].append(round(100 * q["viv_desde_2000"] / cv, 2) if cv else None)
        filas["plantas_medias"].append(round(q["suma_plantas"] / q["con_plantas"], 2) if q["con_plantas"] else None)
        filas["pct_huella_residencial"].append(round(100 * q["huella_residencial"] / q["huella"], 2) if q["huella"] else None)
    tab = pa.table({"cusec": pa.array(filas["cusec"], pa.string()),
                    **{k: pa.array(filas[k], pa.int32()) for k in ("edificios", "edificios_residenciales", "viviendas",
                                                                  "viviendas_estimadas")},
                    **{k: pa.array(filas[k], pa.float32()) for k in ("anio_medio_viviendas", "pct_viv_antes_1980",
                                                                    "pct_viv_desde_2000", "plantas_medias",
                                                                    "pct_huella_residencial")}})
    pq.write_table(tab, os.path.join(ESP, "catastro_malla.parquet"), compression="zstd", compression_level=19)
    sin_viv = sum(1 for v in filas["viviendas"] if v == 0)
    por_prov = collections.defaultdict(collections.Counter)
    for c, v, e in zip(filas["cusec"], filas["viviendas"], filas["edificios"]):
        por_prov[c[:2]]["secciones"] += 1
        por_prov[c[:2]]["viviendas"] += v
        por_prov[c[:2]]["sin_viviendas"] += v == 0
    res = {"malla": malla, "provincias": sorted(provs), "secciones": len(filas["cusec"]),
           "secciones_sin_viviendas": sin_viv, "edificios_fuera": dict(fuera),
           "por_provincia": {p: dict(q) for p, q in sorted(por_prov.items())}}
    _guardar_resumen("variables", res)
    print(json.dumps(res, ensure_ascii=False)[:600])
    return 0


# ------------------------------------------------------------------ pesos

def pesos(d, malla=2026):
    import pyarrow as pa
    import pyarrow.parquet as pq
    import geometrias
    E = cargar_edificios(d)
    provs = sorted(set(E["prov"].tolist()))
    cus_m, _, geo_m, _ = geometrias.cargar(malla, d)
    selm = np.flatnonzero(np.isin(np.array([c[:2] for c in cus_m]), provs))
    am = asignar(E["x"], E["y"], geo_m[selm])
    dest_e = np.array([cus_m[selm[i]] if i >= 0 else "" for i in am], dtype=object)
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
        idx = np.flatnonzero(construido & (E["viviendas"] > 0))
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


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("paso", choices=["preparar", "variables", "pesos", "validar", "todo"])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    pasos = ["preparar", "variables", "pesos", "validar"] if a.paso == "todo" else [a.paso]
    for p in pasos:
        rc = preparar(d) if p == "preparar" else globals()[p](d, a.malla)
        if rc:
            return rc
    return 0


if __name__ == "__main__":
    sys.exit(main())
