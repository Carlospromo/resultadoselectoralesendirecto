"""Transferencias de voto julio 2023 → 2026 por inferencia ecológica (uso interno).

Método (lphom, Romero y Pavía): para cada provincia se busca la matriz de transferencias
P (filas: opción en 2023; columnas: opción en 2026; cada fila suma 1) que mejor reproduce,
sección a sección, el resultado de 2026 a partir del de 2023, minimizando la suma de los
errores absolutos mediante programación lineal. Después, en cada sección se ajusta la matriz
provincial a sus totales de 2023 y 2026 con un ajuste proporcional iterativo (IPF), lo que permite
agregar las transferencias por comunidad, decil de renta, tipo de barrio o tamaño de municipio.

Opciones (censo de residentes, solo secciones comparables):
  2023: PP, PSOE, VOX, Sumar, Nacionalistas, Otros (y blanco), Abstención (y nulos), Nuevos electores
  2026: PP, PSOE, VOX, Sumar/FA, SALF, Nacionalistas, Otros (y blanco), Abstención (y nulos), Bajas
«Nuevos electores» es el aumento de censo de la sección y «Bajas», su disminución (jóvenes que
cumplen 18 años, fallecimientos, cambios de domicilio).

Estabilidad: la estimación se repite con dos mitades aleatorias de las secciones de cada provincia;
la diferencia entre ambas da una idea de la incertidumbre de cada flujo.

    PYTHONPATH=… python tools/informe/transferencias.py secciones.json analisis_secciones.json transferencias.json
"""

import json
import random
import sys

import numpy as np
from scipy.optimize import linprog
from scipy.sparse import coo_matrix

ORIG = ["PP", "PSOE", "VOX", "SUMAR", "NAC", "OTROS", "ABST", "NUEVOS"]
DEST = ["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS", "ABST", "BAJAS"]
NACG = {"ERC", "JUNTS", "BILDU", "PNV", "BNG", "CC", "ADELANTE"}


def vec23(s):
    p = s["p"]
    g = p["g"]
    nac = sum(v for k, v in g.items() if k in NACG)
    main = {k: g.get(k, 0) for k in ("PP", "PSOE", "VOX", "SUMAR")}
    otros = sum(v for k, v in g.items() if k not in NACG and k not in main) + p["b"]
    abst = p["c"] - p["v"] + p["n"]
    nuevos = max(0, s["c"] - p["c"])
    return [main["PP"], main["PSOE"], main["VOX"], main["SUMAR"], nac, otros, abst, nuevos]


def vec26(s):
    g = s["g"]
    nac = sum(v for k, v in g.items() if k in NACG)
    main = {k: g.get(k, 0) for k in ("PP", "PSOE", "VOX", "SUMAR", "SALF")}
    otros = sum(v for k, v in g.items() if k not in NACG and k not in main) + s["b"]
    abst = s["c"] - s["v"] + s["n"]
    bajas = max(0, s["p"]["c"] - s["c"])
    return [main["PP"], main["PSOE"], main["VOX"], main["SUMAR"], main["SALF"], nac, otros, abst, bajas]


def lphom(X, Y):
    """Matriz de transferencias (J×K) que minimiza Σ|XP − Y| con filas que suman 1."""
    n, J = X.shape
    K = Y.shape[1]
    nv = J * K + 2 * n * K
    rows, cols, vals = [], [], []
    r = 0
    for i in range(n):
        for k in range(K):
            for j in range(J):
                if X[i, j]:
                    rows.append(r); cols.append(j * K + k); vals.append(X[i, j])
            rows += [r, r]; cols += [J * K + i * K + k, J * K + n * K + i * K + k]; vals += [1.0, -1.0]
            r += 1
    for j in range(J):
        for k in range(K):
            rows.append(r); cols.append(j * K + k); vals.append(1.0)
        r += 1
    A = coo_matrix((vals, (rows, cols)), shape=(r, nv)).tocsr()
    b = np.concatenate([Y.reshape(-1), np.ones(J)])
    c = np.concatenate([np.zeros(J * K), np.ones(2 * n * K)])
    bounds = [(0, None)] * nv
    # ceros estructurales: los nuevos electores no pueden ser «bajas» y nadie puede ser «nuevo» en 2026
    jn, kb = ORIG.index("NUEVOS"), DEST.index("BAJAS")
    bounds[jn * K + kb] = (0, 0)
    res = linprog(c, A_eq=A, b_eq=b, bounds=bounds, method="highs")
    if res.status != 0:
        raise RuntimeError(res.message)
    P = res.x[:J * K].reshape(J, K)
    err = res.fun
    return P, err


def ipf(x, y, P, it=60):
    """Ajusta la matriz provincial a los totales de una sección (filas x, columnas y)."""
    M = x[:, None] * P
    for _ in range(it):
        cs = M.sum(0)
        f = np.divide(y, cs, out=np.zeros_like(y, dtype=float), where=cs > 0)
        M = M * f[None, :]
        rs = M.sum(1)
        g = np.divide(x, rs, out=np.zeros_like(x, dtype=float), where=rs > 0)
        M = M * g[:, None]
    return M


def main(src, der_path, dst):
    D = json.load(open(src, encoding="utf-8"))
    DER = json.load(open(der_path, encoding="utf-8"))
    meta = D["meta"]
    secs = [s for s in D["sections"] if "p" in s and s["p"]["c"] > 0 and s["c"] > 0]
    byp = {}
    for s in secs:
        byp.setdefault(s["prov"], []).append(s)
    out = {"orig": ORIG, "dest": DEST, "prov": {}, "groups": {}, "sections": {}}
    agg = {}

    def add(key, M):
        agg[key] = agg.get(key, 0) + M

    random.seed(29)
    for prov, ss in sorted(byp.items()):
        X = np.array([vec23(s) for s in ss], float)
        Y = np.array([vec26(s) for s in ss], float)
        P, err = lphom(X, Y)
        hete = err / (2 * Y.sum()) * 100       # % de electores mal asignados por el ajuste
        # estabilidad: dos mitades
        idx = list(range(len(ss)))
        random.shuffle(idx)
        h1, h2 = idx[:len(idx) // 2], idx[len(idx) // 2:]
        try:
            P1, _ = lphom(X[h1], Y[h1])
            P2, _ = lphom(X[h2], Y[h2])
        except RuntimeError:
            P1 = P2 = P
        Mprov = np.zeros((len(ORIG), len(DEST)))
        for s, x, y in zip(ss, X, Y):
            M = ipf(x, y, P)
            Mprov += M
            d = DER.get(s["id"], {})
            add(("ccaa", s["ccaa"]), M)
            add(("nat", "ES"), M)
            if d.get("dec") is not None:
                add(("dec", str(d["dec"] + 1)), M)
            if d.get("typ"):
                add(("typ", d["typ"]), M)
            add(("urb", d.get("urb", "")), M)
            # flujos por sección que usa la lista priorizada
            o, k = ORIG.index, DEST.index
            out.setdefault("local", {})[s["id"]] = np.rint(M).astype(int).tolist()   # matriz completa de la sección
            out["sections"][s["id"]] = {
                "pp23": round(float(x[o("PP")])), "pp_abst": round(float(M[o("PP"), k("ABST")])), "pp_vox": round(float(M[o("PP"), k("VOX")])),
                "pp_psoe": round(float(M[o("PP"), k("PSOE")])), "pp_salf": round(float(M[o("PP"), k("SALF")])),
                "abst_pp": round(float(M[o("ABST"), k("PP")])), "psoe_pp": round(float(M[o("PSOE"), k("PP")])),
                "vox_pp": round(float(M[o("VOX"), k("PP")])), "nuevos_pp": round(float(M[o("NUEVOS"), k("PP")])),
                "psoe_abst": round(float(M[o("PSOE"), k("ABST")])), "psoe_vox": round(float(M[o("PSOE"), k("VOX")])),
            }
        out["prov"][prov] = {"name": meta["provinces"][prov], "n": len(ss), "hete": hete, "P": P.round(4).tolist(),
                             "P_half_diff": np.abs(P1 - P2).round(4).tolist(), "M": Mprov.round(0).tolist()}
        print(prov, meta["provinces"][prov], len(ss), "secciones · error", round(hete, 2), "%", flush=True)
    for (kind, key), M in agg.items():
        out["groups"].setdefault(kind, {})[key] = M.round(0).tolist()
    # incertidumbre nacional: media ponderada de las diferencias entre mitades
    W = sum(np.array(v["M"]).sum(1) for v in out["prov"].values())
    unc = sum(np.array(v["P_half_diff"]) * np.array(v["M"]).sum(1)[:, None] for v in out["prov"].values())
    out["uncertainty"] = (unc / np.maximum(W[:, None], 1) / 2).round(4).tolist()   # ± media mitad de la diferencia
    out["hete_nat"] = float(np.average([v["hete"] for v in out["prov"].values()], weights=[np.array(v["M"]).sum() for v in out["prov"].values()]))
    json.dump(out, open(dst, "w", encoding="utf-8"), separators=(",", ":"))
    N = np.array(out["groups"]["nat"]["ES"])
    print("error nacional", round(out["hete_nat"], 2), "%")
    print("filas = 2023, columnas = 2026 (% de cada opción de 2023)")
    print("        " + " ".join(f"{d[:6]:>7}" for d in DEST))
    for j, o in enumerate(ORIG):
        print(f"{o[:7]:>7} " + " ".join(f"{v:7.1f}" for v in N[j] / max(1, N[j].sum()) * 100), f"  ({N[j].sum():,.0f})")


if __name__ == "__main__":
    main(*sys.argv[1:4])
