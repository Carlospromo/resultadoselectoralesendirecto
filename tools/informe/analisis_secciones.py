"""Análisis por sección censal para el informe sociodemográfico (uso interno).

Lee el JSON de tools/informe/datos_secciones.py y calcula todas las tablas del informe:
voto por deciles de renta, edad, origen, participación, cambio de los barrios,
tipología de secciones, voto urbano y rural, fichas de comunidades y provincias,
el análisis del PP (modelo explicativo, atípicos, secciones bisagra) y las capitales.

    python tools/informe/analisis_secciones.py secciones.json analisis.json
"""

import json
import math
import sys

import numpy as np

G = ["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS"]
NAC = {"ERC", "JUNTS", "BILDU", "PNV", "BNG", "CC", "ADELANTE"}
# columna exportada con el quintil nacional de cada indicador
QCOL = {"edad_media": "qedad", "pct_65mas": "q65", "pct_menores18": "qmen", "pct_unipersonales": "quni",
        "tam_hogar": "qhog", "pct_espanola": "qesp"}

URB = [("rural", "Rural (< 2.000 hab.)", 0, 2000), ("semi", "Intermedio (2.000-10.000)", 2000, 10000),
       ("urb_peq", "Urbano (10.000-50.000)", 10000, 50000), ("urb_med", "Ciudad media (50.000-250.000)", 50000, 250000),
       ("urb_gr", "Gran ciudad (> 250.000)", 250000, 10 ** 9)]


def grp(g):
    out = {k: 0 for k in G}
    for k, v in g.items():
        if k in ("PP", "PSOE", "VOX", "SUMAR", "SALF"):
            out[k] += v
        elif k in NAC:
            out["NAC"] += v
        else:
            out["OTROS"] += v
    return out


def wquant(vals, weights, qs):
    o = np.argsort(vals)
    v, w = np.asarray(vals)[o], np.asarray(weights, dtype=float)[o]
    cw = np.cumsum(w) / w.sum()
    return [float(v[min(len(v) - 1, np.searchsorted(cw, q))]) for q in qs]


def bucket(x, cuts):
    for i, c in enumerate(cuts):
        if x <= c:
            return i
    return len(cuts)


class Agg:
    __slots__ = ("c", "v", "n", "g", "k", "c23", "v23", "n23", "g23", "k23", "a", "a23", "ac", "ac23")

    def __init__(self):
        self.c = self.v = self.n = self.k = 0
        self.g = {x: 0 for x in G}
        self.c23 = self.v23 = self.n23 = self.k23 = 0
        self.g23 = {x: 0 for x in G}
        self.a = [0.0, 0.0]; self.ac = 0
        self.a23 = [0.0, 0.0]; self.ac23 = 0

    def add(self, s, cmp_only=False):
        if cmp_only and "p" not in s:
            return
        self.c += s["c"]; self.v += s["v"]; self.n += s["n"]; self.k += 1
        for x, v in s["gg"].items():
            self.g[x] += v
        if s["a"][0] is not None and s["a"][1] is not None:
            self.a[0] += s["a"][0] * s["c"]; self.a[1] += s["a"][1] * s["c"]; self.ac += s["c"]
        if "p" in s:
            p = s["p"]
            self.c23 += p["c"]; self.v23 += p["v"]; self.n23 += p["n"]; self.k23 += 1
            for x, v in p["gg"].items():
                self.g23[x] += v
            if p["a"][0] is not None:
                self.a23[0] += p["a"][0] * p["c"]; self.a23[1] += (p["a"][1] or 0) * p["c"]; self.ac23 += p["c"]

    def out(self):
        val, val23 = self.v - self.n, self.v23 - self.n23
        r = {"k": self.k, "census": self.c, "part": self.v / self.c * 100 if self.c else None,
             "sh": {x: self.g[x] / val * 100 if val else None for x in G}, "votes": dict(self.g),
             "av": [self.a[0] / self.ac, self.a[1] / self.ac] if self.ac else None}
        if self.k23:
            r.update({"k23": self.k23, "census23": self.c23, "part23": self.v23 / self.c23 * 100,
                      "sh23": {x: self.g23[x] / val23 * 100 if val23 else None for x in G}, "votes23": dict(self.g23),
                      "av23": [self.a23[0] / self.ac23, self.a23[1] / self.ac23] if self.ac23 else None})
        return r


def agg(rows, cmp_only=False):
    a = Agg()
    for s in rows:
        a.add(s, cmp_only)
    return a.out()


def share(s, x, prev=False):
    d = s["p"] if prev else s
    val = d["v"] - d["n"]
    return d["gg"][x] / val * 100 if val else None


def winner(gg):
    return max(gg, key=gg.get)


def pearson(x, y):
    x, y = np.asarray(x, float), np.asarray(y, float)
    ok = np.isfinite(x) & np.isfinite(y)
    x, y = x[ok], y[ok]
    if len(x) < 8 or x.std() == 0 or y.std() == 0:
        return None
    return float(np.corrcoef(x, y)[0, 1])


def slope(x, y):
    x, y = np.asarray(x, float), np.asarray(y, float)
    ok = np.isfinite(x) & np.isfinite(y)
    x, y = x[ok], y[ok]
    if len(x) < 8 or x.std() == 0:
        return None
    return float(np.polyfit(x, y, 1)[0])


def quintile_gap(rows, ind, fn):
    """Diferencia del indicador fn entre el quintil más alto y el más bajo de ind (ponderado por censo)."""
    rr = [s for s in rows if s.get("i24") and s["i24"].get(ind) is not None]
    if len(rr) < 25:
        return None, None, None
    cuts = wquant([s["i24"][ind] for s in rr], [s["c"] for s in rr], [0.2, 0.8])
    lo = [s for s in rr if s["i24"][ind] <= cuts[0]]
    hi = [s for s in rr if s["i24"][ind] > cuts[1]]
    a, b = fn(lo), fn(hi)
    return a, b, (b - a) if a is not None and b is not None else None


def main(src, dst):
    D = json.load(open(src, encoding="utf-8"))
    meta, S = D["meta"], D["sections"]
    for s in S:
        if "p" in s and (s["p"]["v"] - s["p"]["n"] <= 0 or s["v"] - s["n"] <= 0):
            del s["p"]   # sin votos válidos en algún año: no comparable
        s["gg"] = grp(s["g"])
        if "p" in s:
            s["p"]["gg"] = grp(s["p"]["g"])
        pop = s.get("pop") or 0
        s["urb"] = next(k for k, _, lo, hi in URB if lo <= pop < hi)
        s["w26"] = winner(s["gg"])
        if "p" in s:
            s["w23"] = winner(s["p"]["gg"])
            for x in ("PP", "PSOE", "VOX", "SUMAR"):
                s["d" + x] = share(s, x) - share(s, x, True)
            s["dpart"] = s["v"] / s["c"] * 100 - s["p"]["v"] / s["p"]["c"] * 100
    R = {"meta": meta}
    ind = lambda s, k: (s.get("i24") or {}).get(k)
    withI = [s for s in S if s.get("i24") and s["i24"].get("renta_persona")]
    cmpS = [s for s in S if "p" in s]
    cmpI = [s for s in cmpS if s.get("i24") and s["i24"].get("renta_persona")]

    # ── Resumen nacional ──
    R["nat"] = {"all": agg(S), "cmp": agg(cmpS), "n_ine": len(withI), "n_cmp": len(cmpS),
                "census_ine": sum(s["c"] for s in withI)}
    R["nat"]["flips"] = {}
    for s in cmpS:
        if s["w23"] != s["w26"]:
            k = s["w23"] + ">" + s["w26"]
            R["nat"]["flips"][k] = R["nat"]["flips"].get(k, 0) + 1
    R["nat"]["first26"] = {x: sum(1 for s in S if s["w26"] == x) for x in G}
    R["nat"]["first23"] = {x: sum(1 for s in cmpS if s["w23"] == x) for x in G}
    R["nat"]["first26cmp"] = {x: sum(1 for s in cmpS if s["w26"] == x) for x in G}

    # ── 1 · Renta ──
    cuts = wquant([ind(s, "renta_persona") for s in withI], [s["c"] for s in withI], [i / 10 for i in range(1, 10)])
    R["renta_cuts"] = cuts
    dec = [[] for _ in range(10)]
    for s in withI:
        s["dec"] = bucket(s["i24"]["renta_persona"], cuts)
        dec[s["dec"]].append(s)
    R["renta_dec"] = []
    for i, rows in enumerate(dec):
        a = agg(rows)
        c = agg(rows, cmp_only=True)
        flips = {}
        for s in rows:
            if "p" in s and s["w23"] != s["w26"]:
                flips[s["w23"] + ">" + s["w26"]] = flips.get(s["w23"] + ">" + s["w26"], 0) + 1
        R["renta_dec"].append({"d": i + 1, "lo": min(s["i24"]["renta_persona"] for s in rows), "hi": max(s["i24"]["renta_persona"] for s in rows),
                               "all": a, "cmp": c, "flips": flips,
                               "edad": float(np.average([ind(s, "edad_media") or 0 for s in rows], weights=[s["c"] for s in rows])),
                               "esp": float(np.average([ind(s, "pct_espanola") or 0 for s in rows], weights=[s["c"] for s in rows]))})
    # renta 2022 deciles para 2023 (foto de 2023)
    w22 = [s for s in cmpS if s.get("i22") and s["i22"].get("renta_persona")]
    if w22:
        c22 = wquant([s["i22"]["renta_persona"] for s in w22], [s["p"]["c"] for s in w22], [i / 10 for i in range(1, 10)])
        d22 = [[] for _ in range(10)]
        for s in w22:
            d22[bucket(s["i22"]["renta_persona"], c22)].append(s)
        R["renta_dec22"] = [{"d": i + 1, "pp23": sum(s["p"]["gg"]["PP"] for s in rows) / sum(s["p"]["v"] - s["p"]["n"] for s in rows) * 100,
                             "part23": sum(s["p"]["v"] for s in rows) / sum(s["p"]["c"] for s in rows) * 100} for i, rows in enumerate(d22)]
        R["renta_cuts22"] = c22
    R["corr_nat"] = {x: pearson([ind(s, "renta_persona") for s in withI], [share(s, x) for s in withI]) for x in ("PP", "PSOE", "VOX", "SUMAR")}
    R["corr_nat"]["part"] = pearson([ind(s, "renta_persona") for s in withI], [s["v"] / s["c"] * 100 for s in withI])
    w22b = [s for s in w22 if s["p"]["v"] - s["p"]["n"] > 0]
    R["corr_nat23"] = {x: pearson([s["i22"]["renta_persona"] for s in w22b], [share(s, x, True) for s in w22b]) for x in ("PP", "PSOE", "VOX", "SUMAR")} if w22b else None

    # ── 2 · Edad, hogar y matriz renta × edad ──
    def quint_table(key, rows):
        rr = [s for s in rows if ind(s, key) is not None]
        q = wquant([ind(s, key) for s in rr], [s["c"] for s in rr], [0.2, 0.4, 0.6, 0.8])
        b = [[] for _ in range(5)]
        for s in rr:
            i = bucket(ind(s, key), q)
            b[i].append(s)
            s[QCOL[key]] = i + 1  # quintil nacional de la sección (se exporta para filtrar en la web)
        return {"cuts": q, "rows": [{"q": i + 1, "lo": min(ind(s, key) for s in x), "hi": max(ind(s, key) for s in x),
                                     "all": agg(x), "cmp": agg(x, True)} for i, x in enumerate(b)]}
    for key in ("edad_media", "pct_65mas", "pct_menores18", "pct_unipersonales", "tam_hogar", "pct_espanola"):
        R["q_" + key] = quint_table(key, withI)
    t_r = wquant([ind(s, "renta_persona") for s in withI], [s["c"] for s in withI], [1 / 3, 2 / 3])
    wa = [s for s in withI if ind(s, "edad_media") is not None]
    t_e = wquant([ind(s, "edad_media") for s in wa], [s["c"] for s in wa], [1 / 3, 2 / 3])
    mat = {}
    for s in wa:
        key = f'{bucket(s["i24"]["renta_persona"], t_r)}{bucket(s["i24"]["edad_media"], t_e)}'
        s["mx"] = key
        mat.setdefault(key, []).append(s)
    tot_c = sum(s["c"] for s in wa)
    R["matrix"] = {"t_renta": t_r, "t_edad": t_e,
                   "cells": {k: dict(agg(v), w=winner(agg(v)["votes"]), pc=sum(s["c"] for s in v) / tot_c * 100,
                                     cmp=agg(v, True)) for k, v in mat.items()}}

    # ── 3 · Origen: VOX por renta y % españoles ──
    wo = [s for s in withI if ind(s, "pct_espanola") is not None]
    q_r = wquant([ind(s, "renta_persona") for s in wo], [s["c"] for s in wo], [0.2, 0.4, 0.6, 0.8])
    t_o = wquant([ind(s, "pct_espanola") for s in wo], [s["c"] for s in wo], [1 / 3, 2 / 3])
    cells = {}
    for s in wo:
        cells.setdefault(f'{bucket(ind(s, "renta_persona"), q_r)}{bucket(ind(s, "pct_espanola"), t_o)}', []).append(s)
    R["origin"] = {"q_renta": q_r, "t_esp": t_o, "cells": {k: dict(agg(v), cmp=agg(v, True)) for k, v in cells.items()}}
    R["corr_origin"] = {x: pearson([ind(s, "pct_espanola") for s in wo], [share(s, x) for s in wo]) for x in ("PP", "PSOE", "VOX", "SUMAR")}

    # ── 4 · Participación ──
    cI = [s for s in cmpI]
    R["corr_dpart"] = {x: pearson([s["dpart"] for s in cI], [s["d" + x] for s in cI]) for x in ("PP", "PSOE", "VOX", "SUMAR")}
    q_dp = wquant([s["dpart"] for s in cmpS], [s["c"] for s in cmpS], [0.2, 0.4, 0.6, 0.8])
    bb = [[] for _ in range(5)]
    for s in cmpS:
        bb[bucket(s["dpart"], q_dp)].append(s)
    R["dpart_q"] = [{"q": i + 1, "lo": min(s["dpart"] for s in x), "hi": max(s["dpart"] for s in x), "cmp": agg(x, True)} for i, x in enumerate(bb)]

    # ── 5 · Cambio de los barrios (INE 2024 frente a 2022) ──
    ch = [s for s in cmpS if s.get("i24") and s.get("i22") and s["i24"].get("renta_persona") and s["i22"].get("renta_persona")]
    for s in ch:
        s["drenta"] = (s["i24"]["renta_persona"] / s["i22"]["renta_persona"] - 1) * 100
        s["d65"] = (s["i24"].get("pct_65mas") or 0) - (s["i22"].get("pct_65mas") or 0)
        s["desp"] = (s["i24"].get("pct_espanola") or 0) - (s["i22"].get("pct_espanola") or 0)
        s["dpob"] = ((s["i24"].get("poblacion") or 0) / s["i22"]["poblacion"] - 1) * 100 if s["i22"].get("poblacion") else 0
    R["change"] = {"n": len(ch), "renta_growth": float(np.average([s["drenta"] for s in ch], weights=[s["c"] for s in ch])) if ch else None}
    for key in ("drenta", "d65", "desp", "dpob"):
        if not ch:
            break
        q = wquant([s[key] for s in ch], [s["c"] for s in ch], [0.2, 0.4, 0.6, 0.8])
        b = [[] for _ in range(5)]
        for s in ch:
            b[bucket(s[key], q)].append(s)
        R["change"][key] = [{"q": i + 1, "lo": min(s[key] for s in x), "hi": max(s[key] for s in x), "cmp": agg(x, True)} for i, x in enumerate(b)]
        R["change"]["r_" + key] = {x: pearson([s[key] for s in ch], [s["d" + x] for s in ch]) for x in ("PP", "PSOE", "VOX", "SUMAR")}

    # ── 6 · Tipología de secciones ──
    # Nueve tipos. Renta en deciles nacionales (comparables entre provincias), salvo en la provincia de
    # Madrid, que usa los suyos: es la provincia grande con más desigualdad interna (p90/p10 de la renta
    # urbana 2,47 frente a 2,01 en España) y con deciles nacionales el 41 % de su censo sería «acomodado».
    # Cada sección guarda además su decil dentro de la provincia («decp») y, si está en la frontera entre
    # dos tipos, el tipo alternativo («typ2»): el que tendría con una renta un 3 % mayor o menor, 1,5 puntos
    # más o menos de población española, o un año / un punto más o menos de edad media / menores de 18.
    TYPES = [("rural_env", "Rural envejecido"), ("rural", "Rural y pueblos"), ("muy_acomodado", "Urbano muy acomodado"),
             ("acomodado", "Urbano acomodado"), ("medio_alto", "Urbano medio-alto"), ("joven", "Barrio joven y familiar"),
             ("medio", "Urbano medio"), ("inmigracion", "Barrio de inmigración"), ("popular", "Periferia popular")]
    DECILES_PROVINCIALES = {"28"}
    renta_prov = {}
    for s in withI:
        renta_prov.setdefault(s["prov"], []).append(s)
    cuts_prov = {p: wquant([ind(s, "renta_persona") for s in rows], [s["c"] for s in rows], [i / 10 for i in range(1, 10)])
                 for p, rows in renta_prov.items()}
    R["renta_cuts_prov"] = {p: cuts_prov[p] for p in sorted(DECILES_PROVINCIALES) if p in cuts_prov}
    for s in withI:
        s["decp"] = bucket(s["i24"]["renta_persona"], cuts_prov[s["prov"]])

    def tipo_de(s, renta=1.0, d_esp=0.0, d_edad=0.0, d_men=0.0):
        i = s.get("i24") or {}
        rent, edad, esp, men = i.get("renta_persona"), i.get("edad_media"), i.get("pct_espanola"), i.get("pct_menores18")
        if rent is None:
            return None
        edad = None if edad is None else edad + d_edad
        if s["urb"] in ("rural", "semi"):
            return "rural_env" if (edad or 0) >= 48 else "rural"
        esp = None if esp is None else esp + d_esp
        men = None if men is None else men + d_men
        d = bucket(rent * renta, cuts_prov[s["prov"]] if s["prov"] in DECILES_PROVINCIALES else cuts)
        if esp is not None and esp < 78 and d <= 6:
            return "inmigracion"
        if d >= 9:
            return "muy_acomodado"
        if d >= 8:
            return "acomodado"
        if men is not None and men >= 21 and (edad or 99) < 41 and d >= 3:
            return "joven"
        if d >= 6:
            return "medio_alto"
        if d >= 3:
            return "medio"
        return "popular"

    PERTURBACIONES = ({"renta": 0.97}, {"renta": 1.03}, {"d_esp": -1.5}, {"d_esp": 1.5},
                      {"d_edad": -1.0}, {"d_edad": 1.0}, {"d_men": -1.0}, {"d_men": 1.0})

    def typ(s):
        t = tipo_de(s)
        alt = [x for x in (tipo_de(s, **k) for k in PERTURBACIONES) if x and x != t]
        s["typ2"] = max(set(alt), key=alt.count) if alt else None
        return t
    tt = {}
    for s in withI:
        s["typ"] = typ(s)
        if s["typ"]:
            tt.setdefault(s["typ"], []).append(s)
    totc = sum(s["c"] for s in withI)
    R["types"] = []
    for k, lab in TYPES:
        rows = tt.get(k, [])
        if not rows:
            continue
        a = agg(rows)
        R["types"].append({"k": k, "label": lab, "pc": sum(s["c"] for s in rows) / totc * 100, "all": a, "cmp": agg(rows, True),
                           "renta": float(np.average([ind(s, "renta_persona") for s in rows], weights=[s["c"] for s in rows])),
                           "edad": float(np.average([ind(s, "edad_media") or 0 for s in rows], weights=[s["c"] for s in rows])),
                           "esp": float(np.average([ind(s, "pct_espanola") or 0 for s in rows], weights=[s["c"] for s in rows])),
                           "pp_share_of_votes": a["votes"]["PP"] / max(1, sum(agg(v)["votes"]["PP"] for v in tt.values())) * 100})

    # ── 7 · Urbano y rural ──
    R["urban"] = [{"k": k, "label": lab, **{"all": agg([s for s in S if s["urb"] == k]), "cmp": agg([s for s in S if s["urb"] == k], True)}} for k, lab, _, _ in URB]

    # ── 8 · Comunidades y provincias ──
    def unit_card(rows):
        a, c = agg(rows), agg(rows, True)
        wi = [s for s in rows if s.get("i24") and s["i24"].get("renta_persona")]
        lo, hi, gap = quintile_gap(rows, "renta_persona", lambda x: agg(x)["sh"]["PP"] if x else None)
        plo, phi, pgap = quintile_gap(rows, "renta_persona", lambda x: agg(x)["part"] if x else None)
        rural = agg([s for s in rows if s["urb"] in ("rural", "semi")])
        urban = agg([s for s in rows if s["urb"] not in ("rural", "semi")])
        rural_c = agg([s for s in rows if s["urb"] in ("rural", "semi")], True)
        urban_c = agg([s for s in rows if s["urb"] not in ("rural", "semi")], True)
        cm = [s for s in rows if "p" in s]
        return {"k": len(rows), "kc": len(cm), "census": a["census"], "pp": a["sh"]["PP"], "vox": a["sh"]["VOX"], "psoe": a["sh"]["PSOE"],
                "sumar": a["sh"]["SUMAR"], "part": a["part"],
                "dpp": (c["sh"]["PP"] - c["sh23"]["PP"]) if c.get("sh23") else None,
                "dvox": (c["sh"]["VOX"] - c["sh23"]["VOX"]) if c.get("sh23") else None,
                "dpsoe": (c["sh"]["PSOE"] - c["sh23"]["PSOE"]) if c.get("sh23") else None,
                "dpart": (c["part"] - c["part23"]) if c.get("part23") else None,
                "r_pp": pearson([s["i24"]["renta_persona"] for s in wi], [share(s, "PP") for s in wi]) if len(wi) >= 12 else None,
                "pp_q1": lo, "pp_q5": hi, "pp_gap": gap, "part_gap": pgap,
                "pp_rural": rural["sh"]["PP"] if rural["k"] else None, "pp_urban": urban["sh"]["PP"] if urban["k"] else None,
                "dpp_rural": (rural_c["sh"]["PP"] - rural_c["sh23"]["PP"]) if rural_c.get("sh23") and rural_c["k"] else None,
                "dpp_urban": (urban_c["sh"]["PP"] - urban_c["sh23"]["PP"]) if urban_c.get("sh23") and urban_c["k"] else None,
                "pp_first": sum(1 for s in rows if s["w26"] == "PP") / len(rows) * 100,
                "pp_first23": sum(1 for s in cm if s["w23"] == "PP") / len(cm) * 100 if cm else None,
                "to_pp": sum(1 for s in cm if s["w26"] == "PP" and s["w23"] != "PP"),
                "from_pp": sum(1 for s in cm if s["w23"] == "PP" and s["w26"] != "PP"),
                "renta": float(np.average([s["i24"]["renta_persona"] for s in wi], weights=[s["c"] for s in wi])) if wi else None}
    byc, byp = {}, {}
    for s in S:
        byc.setdefault(s["ccaa"], []).append(s)
        byp.setdefault(s["prov"], []).append(s)
    R["ccaa"] = {k: unit_card(v) for k, v in byc.items()}
    R["prov"] = {k: unit_card(v) for k, v in byp.items()}

    # ── 9 · PP a fondo ──
    PP = {}
    totpp, totpp23 = sum(s["gg"]["PP"] for s in withI), sum(s["p"]["gg"]["PP"] for s in withI if "p" in s)
    PP["by_dec_votes"] = [{"d": i + 1, "pc": sum(s["gg"]["PP"] for s in rows) / totpp * 100,
                           "pc23": sum(s["p"]["gg"]["PP"] for s in rows if "p" in s) / totpp23 * 100,
                           "votes": sum(s["gg"]["PP"] for s in rows)} for i, rows in enumerate(dec)]
    PP["by_urb_votes"] = [{"k": k, "label": lab, "pc": sum(s["gg"]["PP"] for s in S if s["urb"] == k) / sum(s["gg"]["PP"] for s in S) * 100,
                           "pc23": sum(s["p"]["gg"]["PP"] for s in cmpS if s["urb"] == k) / sum(s["p"]["gg"]["PP"] for s in cmpS) * 100} for k, lab, _, _ in URB]
    # Modelo explicativo del % PP 2026 (OLS con efectos fijos de provincia)
    feats = ["renta_log", "edad_media", "pct_65mas", "pct_espanola", "tam_hogar", "pct_unipersonales"]
    M = [s for s in withI if all(ind(s, k) is not None for k in ("edad_media", "pct_65mas", "pct_espanola", "tam_hogar", "pct_unipersonales")) and s["v"] - s["n"] > 0]
    provs = sorted({s["prov"] for s in M})

    def design(rows):
        X = []
        for s in rows:
            i = s["i24"]
            row = [math.log(i["renta_persona"]), i["edad_media"], i["pct_65mas"], i["pct_espanola"], i["tam_hogar"], i["pct_unipersonales"]]
            row += [1.0 if s["urb"] == k else 0.0 for k, *_ in URB[1:]]
            row += [1.0 if s["prov"] == p else 0.0 for p in provs]
            X.append(row)
        return np.asarray(X)
    X = design(M)
    mu, sd = X[:, :6].mean(0), X[:, :6].std(0)
    Xs = X.copy(); Xs[:, :6] = (Xs[:, :6] - mu) / sd
    y = np.asarray([share(s, "PP") for s in M])
    w = np.sqrt(np.asarray([s["c"] for s in M], float))
    beta, *_ = np.linalg.lstsq(Xs * w[:, None], y * w, rcond=None)
    pred = Xs @ beta
    resid = y - pred
    ss_res = float(np.sum((resid * w) ** 2)); ss_tot = float(np.sum(((y - np.average(y, weights=w ** 2)) * w) ** 2))
    PP["model"] = {"r2": 1 - ss_res / ss_tot, "n": len(M),
                   "coef": {f: float(beta[j]) for j, f in enumerate(feats)},
                   "urb": {k: float(beta[6 + j]) for j, (k, *_) in enumerate(URB[1:])}}
    # solo provincia (para medir lo que aporta el perfil)
    Xp = Xs[:, 6 + len(URB) - 1:]
    bp, *_ = np.linalg.lstsq(Xp * w[:, None], y * w, rcond=None)
    PP["model"]["r2_prov_only"] = 1 - float(np.sum(((y - Xp @ bp) * w) ** 2)) / ss_tot
    for s, e, p in zip(M, resid, pred):
        s["res"], s["pred"] = float(e), float(p)
    big = [s for s in M if s["c"] >= 500]

    def lab(s):
        return {"id": s["id"], "muni": s["mname"], "prov": meta["provinces"][s["prov"]], "barrio": s.get("barrio"), "c": s["c"],
                "pp": share(s, "PP"), "pred": s["pred"], "res": s["res"], "renta": ind(s, "renta_persona"), "edad": ind(s, "edad_media"),
                "dpp": s.get("dPP"), "w": s["w26"]}
    PP["over"] = [lab(s) for s in sorted(big, key=lambda s: -s["res"])[:15]]
    PP["under"] = [lab(s) for s in sorted(big, key=lambda s: s["res"])[:15]]
    PP["res_prov"] = {p: {"over": [lab(s) for s in sorted([x for x in big if x["prov"] == p], key=lambda s: -s["res"])[:3]],
                          "under": [lab(s) for s in sorted([x for x in big if x["prov"] == p], key=lambda s: s["res"])[:3]],
                          "mean_res": float(np.average([s["res"] for s in M if s["prov"] == p], weights=[s["c"] for s in M if s["prov"] == p]))}
                      for p in provs}
    # Cambio del PP: qué lo explica
    PP["corr_change"] = {k: pearson([s[k] if k in ("dVOX", "dPSOE", "dpart") else (ind(s, k) or 0) for s in cmpI], [s["dPP"] for s in cmpI])
                         for k in ("renta_persona", "edad_media", "pct_65mas", "pct_espanola", "dVOX", "dPSOE", "dpart")}
    PP["dpp_dist"] = {"up": sum(1 for s in cmpS if s["dPP"] > 0.5), "flat": sum(1 for s in cmpS if -0.5 <= s["dPP"] <= 0.5),
                      "down": sum(1 for s in cmpS if s["dPP"] < -0.5),
                      "up_c": sum(s["c"] for s in cmpS if s["dPP"] > 0.5), "down_c": sum(s["c"] for s in cmpS if s["dPP"] < -0.5)}
    PP["vox_competition"] = {"pp_down_vox_up": sum(1 for s in cmpS if s["dPP"] < -1 and s["dVOX"] > 1),
                             "pp_up_vox_down": sum(1 for s in cmpS if s["dPP"] > 1 and s["dVOX"] < -1),
                             "both_up": sum(1 for s in cmpS if s["dPP"] > 1 and s["dVOX"] > 1),
                             "r": pearson([s["dPP"] for s in cmpS], [s["dVOX"] for s in cmpS])}
    PP["bastions"] = {"gt50": sum(1 for s in S if share(s, "PP") and share(s, "PP") > 50), "gt50_23": sum(1 for s in cmpS if share(s, "PP", True) > 50),
                      "gt50_cmp": sum(1 for s in cmpS if share(s, "PP") > 50),
                      "lt15": sum(1 for s in S if share(s, "PP") is not None and share(s, "PP") < 15), "lt15_23": sum(1 for s in cmpS if share(s, "PP", True) < 15),
                      "lt15_cmp": sum(1 for s in cmpS if share(s, "PP") < 15)}
    # Secciones bisagra: PP segundo a menos de 5 puntos
    sw = []
    for s in S:
        val = s["v"] - s["n"]
        if not val:
            continue
        ordered = sorted(s["gg"].items(), key=lambda x: -x[1])
        if ordered[1][0] == "PP" and (ordered[0][1] - ordered[1][1]) / val * 100 < 5 and ordered[0][0] != "OTROS":
            sw.append((s, ordered[0][0], (ordered[0][1] - ordered[1][1])))
    PP["swing"] = {"n": len(sw), "census": sum(x[0]["c"] for x in sw), "votes_needed": sum(x[2] for x in sw),
                   "vs": {g: sum(1 for x in sw if x[1] == g) for g in G},
                   "by_prov": sorted([(meta["provinces"][p], sum(1 for x in sw if x[0]["prov"] == p)) for p in provs], key=lambda x: -x[1])[:15],
                   "by_type": {t: sum(1 for x in sw if x[0].get("typ") == t) for t, _ in TYPES}}
    lead = []
    for s in S:
        val = s["v"] - s["n"]
        if not val or s["w26"] != "PP":
            continue
        ordered = sorted(s["gg"].items(), key=lambda x: -x[1])
        if (ordered[0][1] - ordered[1][1]) / val * 100 < 5:
            lead.append((s, ordered[1][0]))
    PP["fragile"] = {"n": len(lead), "census": sum(x[0]["c"] for x in lead), "vs": {g: sum(1 for x in lead if x[1] == g) for g in G}}
    PP["flips_by_type"] = {t: {"to": sum(1 for s in rows if "p" in s and s["w26"] == "PP" and s["w23"] != "PP"),
                               "from": sum(1 for s in rows if "p" in s and s["w23"] == "PP" and s["w26"] != "PP")} for t, rows in tt.items()}
    PP["by_type_change"] = {t["k"]: (t["cmp"]["sh"]["PP"] - t["cmp"]["sh23"]["PP"]) for t in R["types"] if t["cmp"].get("sh23")}
    R["pp"] = PP

    # ── 10 · Capitales ──
    caps = meta["capitals"]
    R["capitals"] = {}
    for code, name in caps.items():
        rows = [s for s in S if s["muni"] == code]
        if not rows:
            continue
        card = unit_card(rows)
        wi = [s for s in rows if s.get("i24") and s["i24"].get("renta_persona")]
        terc = []
        if len(wi) >= 9:
            tc = wquant([s["i24"]["renta_persona"] for s in wi], [s["c"] for s in wi], [1 / 3, 2 / 3])
            for j in range(3):
                b = [s for s in wi if bucket(s["i24"]["renta_persona"], tc) == j]
                a, c = agg(b), agg(b, True)
                terc.append({"lo": min(s["i24"]["renta_persona"] for s in b), "hi": max(s["i24"]["renta_persona"] for s in b),
                             "pp": a["sh"]["PP"], "psoe": a["sh"]["PSOE"], "vox": a["sh"]["VOX"], "part": a["part"],
                             "dpp": (c["sh"]["PP"] - c["sh23"]["PP"]) if c.get("sh23") else None})
        # barrios (o secciones) con más y menos PP
        units = {}
        for s in rows:
            key = s.get("barrio") or ("Sección " + s["id"][5:7] + "-" + s["id"][7:])
            units.setdefault(key, []).append(s)
        ua = []
        for k, v in units.items():
            a, c = agg(v), agg(v, True)
            if a["census"] < 800:
                continue
            ua.append({"name": k, "census": a["census"], "pp": a["sh"]["PP"], "dpp": (c["sh"]["PP"] - c["sh23"]["PP"]) if c.get("sh23") else None,
                       "part": a["part"], "renta": float(np.average([s["i24"]["renta_persona"] for s in v if s.get("i24") and s["i24"].get("renta_persona")],
                                                                    weights=[s["c"] for s in v if s.get("i24") and s["i24"].get("renta_persona")])) if any(s.get("i24") and s["i24"].get("renta_persona") for s in v) else None})
        R["capitals"][code] = dict(card, name=name, prov=meta["provinces"][code[:2]], terc=terc,
                                   by_barrio=any(s.get("barrio") for s in rows),
                                   top=sorted(ua, key=lambda x: -x["pp"])[:4], bottom=sorted(ua, key=lambda x: x["pp"])[:4],
                                   up=sorted([u for u in ua if u["dpp"] is not None], key=lambda x: -x["dpp"])[:3],
                                   down=sorted([u for u in ua if u["dpp"] is not None], key=lambda x: x["dpp"])[:3],
                                   over=[lab(s) for s in sorted([s for s in rows if "res" in s and s["c"] >= 400], key=lambda s: -s["res"])[:3]],
                                   under=[lab(s) for s in sorted([s for s in rows if "res" in s and s["c"] >= 400], key=lambda s: s["res"])[:3]],
                                   mean_res=float(np.average([s["res"] for s in rows if "res" in s], weights=[s["c"] for s in rows if "res" in s])) if any("res" in s for s in rows) else None,
                                   census_by={s["id"]: s["c"] for s in rows},
                                   map={s["id"]: [round(share(s, "PP"), 1) if share(s, "PP") is not None else None,
                                                  round(s["dPP"], 1) if "dPP" in s else None, s["w26"]] for s in rows})
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(R, fh, ensure_ascii=False, separators=(",", ":"))
    # atributos derivados de cada sección (para transferencias y la lista priorizada)
    der = {s["id"]: {"dec": s.get("dec"), "decp": s.get("decp"), "typ": s.get("typ"), "typ2": s.get("typ2"), "urb": s["urb"],
                     "pred": s.get("pred"), "res": s.get("res"),
                     **{c: s.get(c) for c in (*QCOL.values(), "mx")}} for s in S}
    with open(dst.replace(".json", "_secciones.json"), "w", encoding="utf-8") as fh:
        json.dump(der, fh, separators=(",", ":"))
    print("ok", len(R["capitals"]), "capitales · R² modelo PP", round(PP["model"]["r2"], 3), "· solo provincia", round(PP["model"]["r2_prov_only"], 3))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
