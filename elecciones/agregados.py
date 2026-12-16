"""Agregados de la página pública «Análisis», por ámbito (España, comunidad o provincia).

Se calculan sumando las filas públicas por sección (``elecciones/data/analisis/secciones/*.json``),
así que un filtro por comunidad o provincia usa exactamente los mismos datos que el mapa de secciones.
Los cortes (deciles de renta, quintiles de edad y hogar, terciles de la matriz) son siempre los
nacionales del análisis, para que los territorios se puedan comparar entre sí; en las provincias con
deciles propios (Madrid) se añaden además los deciles provinciales.

Cada provincia se acumula una vez y se guarda solo el resultado (unos pocos cientos de números): las
filas por sección no se quedan en memoria. Nada de aquí sale de la zona interna.
"""

import functools
import os
import unicodedata

from elecciones import analisis

G = ("PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS")
NG = len(G)
PROVINCIAS = tuple(f"{i:02d}" for i in range(1, 53))
DECILES_PROVINCIALES = ("28",)       # igual que tools/informe/analisis_secciones.py
QUINTILES = (("qedad", "edad_media", "Edad media", "años"),
             ("q65", "pct_65mas", "Mayores de 65", "%"),
             ("qmen", "pct_menores18", "Menores de 18", "%"),
             ("quni", "pct_unipersonales", "Hogares de una persona", "%"),
             ("qhog", "tam_hogar", "Tamaño medio del hogar", "personas"),
             ("qesp", "pct_espanola", "Población de nacionalidad española", "%"))
MIN_SECCIONES = 20     # por debajo, la web muestra el dato atenuado y con aviso

# Posiciones en el acumulador: 2026 (todas), 2026 (comparables), 2023 (comparables), modelo y frontera
K, C, V, N = 0, 1, 2, 3
GV = 4                              # votos por grupo 2026
KC, CC, VC, NC = 4 + NG, 5 + NG, 6 + NG, 7 + NG
GC = 8 + NG                         # votos por grupo 2026 en secciones comparables
C23, V23, N23 = 8 + 2 * NG, 9 + 2 * NG, 10 + 2 * NG
G23 = 11 + 2 * NG
PRED, PVAL, PPP, FRONT = 11 + 3 * NG, 12 + 3 * NG, 13 + 3 * NG, 14 + 3 * NG
LARGO = 15 + 3 * NG


def _vacio():
    return [0] * LARGO


def _sumar(dst, src):
    for i, x in enumerate(src):
        dst[i] += x


def _fila_a_acumulador(r, ci):
    a = _vacio()
    a[K], a[C], a[V], a[N] = 1, r[ci["c"]] or 0, r[ci["v"]] or 0, r[ci["n"]] or 0
    for j, g in enumerate(G):
        a[GV + j] = r[ci[g]] or 0
    if r[ci["cmp"]]:
        a[KC], a[CC], a[VC], a[NC] = 1, a[C], a[V], a[N]
        a[C23], a[V23], a[N23] = r[ci["c23"]] or 0, r[ci["v23"]] or 0, r[ci["n23"]] or 0
        for j, g in enumerate(G):
            a[GC + j] = a[GV + j]
            a[G23 + j] = r[ci[g + "23"]] or 0
    pred = r[ci["pred"]] if "pred" in ci else None
    val = a[V] - a[N]
    if pred is not None and val > 0:
        a[PRED], a[PVAL], a[PPP] = pred * val, val, a[GV]
    if "typ2" in ci and r[ci["typ2"]]:
        a[FRONT] = 1
    return a


@functools.lru_cache(maxsize=64)
def _provincia(prov):
    """{dimensión: {valor: acumulador}} de una provincia; None si no hay datos."""
    data = analisis._read(os.path.join(analisis.PUBLIC_DIR, "secciones", f"{prov}.json"))
    if not data:
        return None
    ci = {c: i for i, c in enumerate(data["columnas"])}
    dims = ["dec", "typ", "urb", "mx"] + [q[0] for q in QUINTILES]
    if prov in DECILES_PROVINCIALES:
        dims.append("decp")
    out = {"total": {"": _vacio()}, "muni": {}}
    for d in dims:
        out[d] = {}
    for r in data["filas"]:
        a = _fila_a_acumulador(r, ci)
        _sumar(out["total"][""], a)
        _sumar(out["muni"].setdefault(r[ci["muni"]], _vacio()), a)
        for d in dims:
            if d in ci and r[ci[d]] is not None:
                _sumar(out[d].setdefault(str(r[ci[d]]), _vacio()), a)
    out["nombres_muni"] = data.get("municipios", {})
    return out


def _resumen(a):
    """Cifras legibles de un acumulador: % sobre votos válidos (incluye blancos, como el análisis)."""
    val, valc, val23 = a[V] - a[N], a[VC] - a[NC], a[V23] - a[N23]
    pct = lambda x, d: round(x / d * 100, 2) if d else None  # noqa: E731
    out = {"k": a[K], "censo": a[C], "part": pct(a[V], a[C]),
           "sh": {g: pct(a[GV + j], val) for j, g in enumerate(G)},
           "votos": {g: a[GV + j] for j, g in enumerate(G)},
           "k_cmp": a[KC]}
    if a[KC]:
        out.update({"part_cmp": pct(a[VC], a[CC]), "part23": pct(a[V23], a[C23]),
                    "sh_cmp": {g: pct(a[GC + j], valc) for j, g in enumerate(G)},
                    "sh23": {g: pct(a[G23 + j], val23) for j, g in enumerate(G)},
                    "votos23": {g: a[G23 + j] for j, g in enumerate(G)}})
    if a[PVAL]:
        out["pp_esperado"] = round(a[PRED] / a[PVAL], 2)
        out["pp_real_modelo"] = pct(a[PPP], a[PVAL])
    if a[FRONT]:
        out["frontera"] = a[FRONT]
    return out


def _territorios():
    t = analisis.publico("territorios") or {}
    return t.get("provincias", {}), t.get("ccaa_de_provincia", {})


def ambitos():
    """Opciones del filtro: comunidades (con sus provincias) ordenadas por nombre."""
    provs, ccaa_de = _territorios()
    ccaa = {}
    for p, (c, nombre) in ccaa_de.items():
        ccaa.setdefault(c, {"codigo": c, "nombre": nombre, "provincias": []})["provincias"].append(
            {"codigo": p, "nombre": provs.get(p, p)})
    orden = lambda x: unicodedata.normalize("NFD", x["nombre"]).encode("ascii", "ignore").decode().lower()  # noqa: E731
    out = sorted(ccaa.values(), key=orden)
    for c in out:
        c["provincias"].sort(key=orden)
    return out


def resolver(ambito):
    """'' o 'es' → España; 'ccaa-XX' → comunidad; 'prov-XX' → provincia. None si no existe."""
    provs, ccaa_de = _territorios()
    if ambito in ("", "es", None):
        return {"tipo": "nacional", "codigo": "es", "nombre": "España"}, list(PROVINCIAS)
    tipo, _, cod = ambito.partition("-")
    if tipo == "prov" and cod in provs:
        return {"tipo": "provincia", "codigo": cod, "nombre": provs[cod],
                "ccaa": ccaa_de.get(cod, [None])[0]}, [cod]
    if tipo == "ccaa":
        miembros = sorted(p for p, (c, _) in ccaa_de.items() if c == cod)
        if miembros:
            return {"tipo": "ccaa", "codigo": cod, "nombre": ccaa_de[miembros[0]][1]}, miembros
    return None, None


def _cortes_nacionales():
    nac = analisis.publico("nacional") or {}
    renta = [{"d": r["d"], "lo": r.get("lo"), "hi": r.get("hi")} for r in nac.get("renta_dec", [])]
    quint = {}
    for col, key, label, unidad in QUINTILES:
        q = nac.get("q_" + key) or {}
        quint[col] = {"variable": key, "etiqueta": label, "unidad": unidad,
                      "tramos": [{"q": r["q"], "lo": r.get("lo"), "hi": r.get("hi")} for r in q.get("rows", [])]}
    mat = nac.get("matrix") or {}
    urb = [(u["k"], u["label"]) for u in nac.get("urban", [])]
    return renta, quint, {"t_renta": mat.get("t_renta"), "t_edad": mat.get("t_edad")}, urb


@functools.lru_cache(maxsize=128)
def resumen(ambito=""):
    """Todo lo que pinta la página «Análisis» para un ámbito. None si el ámbito no existe."""
    info, provs = resolver(ambito)
    if info is None:
        return None
    acc = {}
    sin_2023 = {}
    nombres_prov, _ = _territorios()
    por_prov = {}
    for p in provs:
        d = _provincia(p)
        if d is None:
            continue
        por_prov[p] = d["total"][""]
        t = d["total"][""]
        falta = [g for j, g in enumerate(G[:4]) if t[KC] and t[G23 + j] == 0 and t[GC + j] > 0]
        if falta:
            sin_2023[p] = falta
        for dim, vals in d.items():
            if dim in ("muni", "nombres_muni"):
                continue
            for v, a in vals.items():
                _sumar(acc.setdefault(dim, {}).setdefault(v, _vacio()), a)
    if not por_prov:
        return None

    renta, quint, matriz, urb = _cortes_nacionales()
    tot = acc.get("total", {}).get("", _vacio())

    def serie(dim, orden):
        vals = acc.get(dim, {})
        return [{"v": v, **_resumen(vals[v])} for v in orden if v in vals]

    out = {"ambito": info, "grupos": list(G), "min_secciones": MIN_SECCIONES,
           "total": _resumen(tot),
           "renta": {"tramos": renta, "filas": serie("dec", [str(i) for i in range(1, 11)])},
           "quintiles": {col: {**q, "filas": serie(col, [str(i) for i in range(1, 6)])} for col, q in quint.items()},
           "tipos": [{"id": k, "etiqueta": lab, **_resumen(acc["typ"][k])}
                     for k, lab in analisis.TIPOS.items() if k in acc.get("typ", {})],
           "urbano": [{"id": k, "etiqueta": lab, **_resumen(acc["urb"][k])} for k, lab in urb if k in acc.get("urb", {})],
           "matriz": {**matriz, "celdas": {k: _resumen(a) for k, a in acc.get("mx", {}).items()}},
           "sin_2023": [{"prov": p, "nombre": nombres_prov.get(p, p), "grupos": g} for p, g in sorted(sin_2023.items())]}
    # deciles propios: solo si el ámbito es exactamente una provincia que los usa
    if info["tipo"] == "provincia" and info["codigo"] in DECILES_PROVINCIALES:
        nac = analisis.publico("nacional") or {}
        out["renta_provincial"] = {"cortes": (nac.get("renta_cuts_prov") or {}).get(info["codigo"]),
                                   "filas": serie("decp", [str(i) for i in range(1, 11)])}
    # desglose territorial: comunidades (España), provincias (comunidad) o municipios grandes (provincia)
    if info["tipo"] == "nacional":
        provs_n, ccaa_de = _territorios()
        cc = {}
        for p, a in por_prov.items():
            c, nombre = ccaa_de.get(p, (p, p))
            _sumar(cc.setdefault((c, nombre), _vacio()), a)
        out["desglose"] = {"nivel": "Comunidad", "filas": sorted(
            ({"codigo": c, "nombre": n, "ambito": f"ccaa-{c}", **_resumen(a)} for (c, n), a in cc.items()),
            key=lambda x: -x["censo"])}
    elif info["tipo"] == "ccaa":
        out["desglose"] = {"nivel": "Provincia", "filas": sorted(
            ({"codigo": p, "nombre": nombres_prov.get(p, p), "ambito": f"prov-{p}", **_resumen(a)} for p, a in por_prov.items()),
            key=lambda x: -x["censo"])}
    else:
        d = _provincia(info["codigo"])
        filas = sorted(({"codigo": m, "nombre": d["nombres_muni"].get(m, m), **_resumen(a)} for m, a in d["muni"].items()),
                       key=lambda x: -x["censo"])
        out["desglose"] = {"nivel": "Municipio", "filas": filas[:25], "total_municipios": len(filas)}
    return out


def clear_cache():
    _provincia.cache_clear()
    resumen.cache_clear()
