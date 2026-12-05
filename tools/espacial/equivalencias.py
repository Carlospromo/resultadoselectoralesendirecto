"""Tabla de equivalencias entre las secciones censales de cada año y la malla común (por defecto, 2026).

    python tools/espacial/equivalencias.py [--datos DIR] [--malla 2026] [--anio 2011 ...] [--salida DIR]

Para cada sección de origen se calcula qué parte de su superficie cae en cada sección de la malla.
Reglas:

* El reparto se hace **dentro del mismo municipio** cuando el municipio sigue existiendo en la malla,
  para que los totales municipales se conserven exactamente. Si el municipio ha desaparecido (fusión)
  o ha cambiado de código, se reparte entre las secciones que lo cubren, sea cual sea su municipio.
* Las astillas de digitalización no cuentan: una pieza se conserva si supone al menos el 2 % del
  origen o al menos la mitad del destino. Después se reparten los pesos para que sumen 1.
* Una sección sin ninguna pieza (por ejemplo, costa redibujada) se asigna a la sección de la malla
  más cercana de su municipio y se marca como dudosa.

Clasificación de cada sección de origen:
  identica      mismo código y la misma superficie (índice de Jaccard ≥ 0,97)
  retocada      mismo código; sus límites solo cambian en retoques de línea (≥ 90 % de su superficie
                cae en la sección de la malla con su código y cubre ≥ 90 % de esta)
  recodificada  misma superficie con otro código
  fusionada     cae entera en una sección de la malla que además recibe otras
  dividida      se reparte entre varias secciones de la malla que caen casi enteras dentro de ella
  redibujada    cualquier otro cambio de límites
Marcas: dudosa (cobertura < 90 % o sin pieza), municipio_cambiado.

Salida: SALIDA/AAAA.parquet (anio, origen, destino, peso, cobertura, clase, flags) y SALIDA/AAAA.json
con el resumen. SALIDA por defecto: elecciones/data/espacial/equivalencias/.
"""

import argparse
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapely

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
from descargar import datos_dir  # noqa: E402
from geometrias import cargar  # noqa: E402

MIN_ORIGEN, MIN_DESTINO, JACCARD, COBERTURA, RETOQUE = 0.02, 0.5, 0.97, 0.90, 0.90
CLASES = ("identica", "retocada", "recodificada", "fusionada", "dividida", "redibujada")
SALIDA = os.path.join(ROOT, "elecciones", "data", "espacial", "equivalencias")
_T = {}


def _init(d, malla):
    tc, tm, tg, ta = cargar(malla, d)
    shapely.prepare(tg)
    _T.update(c=tc, m=tm, g=tg, a=ta, tree=shapely.STRtree(tg))


def _piezas(args):
    """Intersecciones (i_origen, j_malla, área) de un bloque de secciones de origen."""
    idx, geoms = args
    T = _T
    src_i, tgt_j = T["tree"].query(geoms, predicate="intersects")
    if not len(src_i):
        return idx[:0], src_i, np.zeros(0)
    inter = shapely.area(shapely.intersection(geoms[src_i], T["g"][tgt_j], grid_size=0.01))
    return idx[src_i], tgt_j, inter


def calcular(anio, malla, d, workers=4):
    sc, sm, sg, sa = cargar(anio, d)
    tc, tm, tg, ta = cargar(malla, d)
    n = len(sc)
    bloques = [(np.arange(i, min(i + 2000, n)), sg[i:i + 2000]) for i in range(0, n, 2000)]
    I, J, A = [], [], []
    with ProcessPoolExecutor(workers, initializer=_init, initargs=(d, malla)) as ex:
        for i, j, a in ex.map(_piezas, bloques):
            I.append(i); J.append(j); A.append(a)
    I, J, A = np.concatenate(I), np.concatenate(J), np.concatenate(A)
    keep = A > 0
    I, J, A = I[keep], J[keep], A[keep]
    tmun = set(tm)
    tidx = {c: k for k, c in enumerate(tc)}
    by_src = {}
    for i, j, a in zip(I.tolist(), J.tolist(), A.tolist()):
        by_src.setdefault(i, []).append((j, a))
    # cuántos orígenes reciben piezas «grandes» de cada destino (para distinguir fusiones)
    filas = {"anio": [], "origen": [], "destino": [], "peso": [], "cobertura": [], "clase": [], "dudosa": [],
             "municipio_cambiado": []}
    clases = []
    entradas_destino = np.zeros(len(tc), dtype=int)
    prov = []
    for i in range(n):
        pcs = by_src.get(i, [])
        mismo = sm[i] in tmun
        if mismo:
            pcs_m = [(j, a) for j, a in pcs if tm[j] == sm[i]]
            if pcs_m:
                pcs = pcs_m
        ok = [(j, a) for j, a in pcs if a / sa[i] >= MIN_ORIGEN or a / ta[j] >= MIN_DESTINO]
        if not ok and pcs:
            ok = [max(pcs, key=lambda x: x[1])]
        cobertura = sum(a for _, a in ok) / sa[i] if sa[i] else 0
        dudosa = False
        if not ok:
            # sin pieza: la sección más cercana del mismo municipio (o de cualquiera)
            cand = [k for k, m in enumerate(tm) if m == sm[i]] if mismo else []
            cand = np.array(cand) if cand else np.arange(len(tc))
            dist = shapely.distance(sg[i], tg[cand])
            ok = [(int(cand[int(np.argmin(dist))]), 0.0)]
            dudosa = True
        tot = sum(a for _, a in ok)
        pesos = [(j, (a / tot) if tot else 1.0 / len(ok), a) for j, a in ok]
        dudosa = dudosa or cobertura < COBERTURA
        prov.append((i, pesos, cobertura, dudosa, not mismo))
        for j, w, _ in pesos:
            if w >= 0.5:
                entradas_destino[j] += 1
    for i, pesos, cobertura, dudosa, mcamb in prov:
        jd, wd, ad = max(pesos, key=lambda x: x[1])
        if len(pesos) == 1:
            j, _, a = pesos[0]
            jac = a / (sa[i] + ta[j] - a) if a else 0
            if jac >= JACCARD:
                clase = "identica" if tc[j] == sc[i] else "recodificada"
            elif tc[j] == sc[i] and sa[i] and a / sa[i] >= RETOQUE and a / ta[j] >= RETOQUE:
                clase = "retocada"
            elif a / ta[j] < JACCARD and entradas_destino[j] > 1:
                clase = "fusionada"
            else:
                clase = "redibujada"
        elif tc[jd] == sc[i] and sa[i] and ad / sa[i] >= RETOQUE and ad / ta[jd] >= RETOQUE:
            clase = "retocada"
        else:
            dentro = all(a / ta[j] >= 0.9 for j, _, a in pesos)
            clase = "dividida" if dentro else "redibujada"
        clases.append(clase)
        for j, w, a in pesos:
            filas["anio"].append(anio); filas["origen"].append(sc[i]); filas["destino"].append(tc[j])
            filas["peso"].append(w); filas["cobertura"].append(cobertura)
            filas["clase"].append(clase); filas["dudosa"].append(dudosa); filas["municipio_cambiado"].append(mcamb)
    tab = pa.table({"anio": pa.array(filas["anio"], pa.int16()), "origen": pa.array(filas["origen"], pa.string()),
                    "destino": pa.array(filas["destino"], pa.string()), "peso": pa.array(filas["peso"], pa.float32()), "cobertura": pa.array(filas["cobertura"], pa.float32()),
                    "clase": pa.array(filas["clase"], pa.dictionary(pa.int8(), pa.string())),
                    "dudosa": pa.array(filas["dudosa"], pa.bool_()), "municipio_cambiado": pa.array(filas["municipio_cambiado"], pa.bool_())})
    cnt = {k: clases.count(k) for k in CLASES}
    recibe = {}
    for o, dd in zip(filas["origen"], filas["destino"]):
        recibe.setdefault(dd, set()).add(o)
    resumen = {
        "anio": anio, "malla": malla, "secciones_origen": n, "secciones_malla": len(tc), "filas": tab.num_rows,
        "clases": cnt, "pct_clases": {k: round(v / n * 100, 2) for k, v in cnt.items()},
        "dudosas": int(sum(1 for p in prov if p[3])), "sin_pieza": int(sum(1 for p in prov if p[2] == 0)),
        "municipio_cambiado": int(sum(1 for p in prov if p[4])),
        "malla_sin_origen": int(sum(1 for c in tc if c not in recibe)),
        "umbral": {"min_origen": MIN_ORIGEN, "min_destino": MIN_DESTINO, "jaccard": JACCARD, "cobertura": COBERTURA, "retoque": RETOQUE},
    }
    return tab, resumen


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    ap.add_argument("--anio", type=int, action="append")
    ap.add_argument("--salida", default=SALIDA)
    ap.add_argument("--workers", type=int, default=4)
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    anios = a.anio or sorted(int(f[:4]) for f in os.listdir(os.path.join(d, "geom")) if f.endswith(".parquet"))
    os.makedirs(a.salida, exist_ok=True)
    for y in anios:
        tab, res = calcular(y, a.malla, d, a.workers)
        pq.write_table(tab, os.path.join(a.salida, f"{y}.parquet"), compression="zstd", compression_level=19)
        with open(os.path.join(a.salida, f"{y}.json"), "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, indent=1)
        print(y, "→", a.malla, res["pct_clases"], "dudosas", res["dudosas"], "sin pieza", res["sin_pieza"], flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
