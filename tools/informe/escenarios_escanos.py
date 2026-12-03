"""Del barrio al escaño: escenarios de escaños por bloques (uso interno).

Parte del recuento provisional de 2026 por sección censal (candidaturas reales y voto en blanco),
lo suma por provincia y reparte los escaños con D'Hondt y la barrera del 3 % del voto válido.
La base reproduce los 350 escaños oficiales. Cada escenario mueve votos dentro de las secciones,
usando las transferencias estimadas en cada una (tools/informe/transferencias.py), y vuelve a repartir.

Bloques: Derecha (PP con UPN-PP, VOX, SALF) · Izquierda (PSOE, Sumar/FA y confluencias, Podemos) ·
Nacionalistas de izquierda (ERC, EH Bildu, BNG, Adelante Andalucía) · Nacionalistas de centro-derecha
(Junts, PNV, CC) · Otros.

Escenarios:
  1  Margen de la mayoría: traslado uniforme de votos de la derecha a la izquierda en cada provincia.
  2  Equilibrio en la derecha: el PP recupera parte de sus votantes de 2023 que se fueron a VOX.
  3  El voto de SALF: todo al PP, todo a VOX o de vuelta a su origen de 2023.
  4  Votante transversal del PSOE: más trasvase PSOE → PP donde ya ocurre.
  5  Participación de 2023: cada sección vuelve a su participación de julio de 2023 y dejan de votar
     quienes llegaron desde la abstención o como nuevos electores, según las transferencias.
  6  Unificación de la izquierda alternativa: Sumar/FA, sus confluencias y Podemos en una sola lista.
  7  Defensa: VOX gana 2 puntos al PP en las secciones donde el PP gana por menos de 5.
  8  Trabajo de campo: se convierte una parte de los votos potenciales de las secciones prioritarias.
Además: coste del siguiente escaño del PP y de la derecha en cada provincia según de dónde salgan
los votos, margen del último escaño, y curvas de rendimiento.

    python tools/informe/escenarios_escanos.py secciones.json transferencias.json prioritarias.json totales26.json salida.json salida.xlsx
"""

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
from elecciones.parties import group_of  # noqa: E402

BLOC = {"PP": "DER", "VOX": "DER", "SALF": "DER", "PSOE": "IZQ", "SUMAR": "IZQ", "PODEMOS": "IZQ",
        "ERC": "NACI", "BILDU": "NACI", "BNG": "NACI", "ADELANTE": "NACI", "JUNTS": "NACD", "PNV": "NACD", "CC": "NACD"}
BLOCS = ["DER", "IZQ", "NACI", "NACD", "OTR"]
ORIG = ["PP", "PSOE", "VOX", "SUMAR", "NAC", "OTROS", "ABST", "NUEVOS"]
DEST = ["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS", "ABST", "BAJAS"]
NACG = {"ERC", "JUNTS", "BILDU", "PNV", "BNG", "CC", "ADELANTE"}


def bloc(sig):
    return BLOC.get(group_of(sig), "OTR")


def dhondt(sig, blank, seats):
    valid = sum(sig.values()) + blank
    q = [(v / d, k) for k, v in sig.items() if v > 0 and v >= 0.03 * valid for d in range(1, seats + 1)]
    q.sort(reverse=True)
    w = {}
    for _, k in q[:seats]:
        w[k] = w.get(k, 0) + 1
    return w


class Model:
    def __init__(self, S, TOT):
        self.seats = {r["prov"]: r["seats"] for r in TOT}
        self.base = {}
        for s in S:
            p = self.base.setdefault(s["prov"], {"sig": {}, "b": 0})
            p["b"] += s["b"]
            for k, v in s["sig"].items():
                p["sig"][k] = p["sig"].get(k, 0) + v
        # siglas principal de cada grupo en cada provincia
        self.main = {}
        for p, d in self.base.items():
            m = {}
            for k, v in d["sig"].items():
                g = group_of(k)
                if g not in m or v > d["sig"][m[g]]:
                    m[g] = k
            self.main[p] = m

    def result(self, delta=None, merge=None):
        """delta: {prov: {siglas: Δvotos, "__blank": Δ}} · merge: {prov: (nuevas siglas, [siglas a fusionar])}"""
        out = {}
        for p, d in self.base.items():
            sig = dict(d["sig"])
            b = d["b"]
            for k, v in (delta or {}).get(p, {}).items():
                if k == "__blank":
                    b = max(0, b + v)
                else:
                    sig[k] = max(0.0, sig.get(k, 0) + v)
            if merge and p in merge:
                name, parts = merge[p]
                tot = sum(sig.pop(k, 0) for k in parts)
                if tot:
                    sig[name] = sig.get(name, 0) + tot
            out[p] = dhondt(sig, b, self.seats[p])
        return out

    def one(self, p, dp):
        """reparto de una sola provincia con un delta {siglas: Δ}."""
        d = self.base[p]
        sig = dict(d["sig"])
        b = d["b"]
        for k, v in dp.items():
            if k == "__blank":
                b = max(0, b + v)
            else:
                sig[k] = max(0.0, sig.get(k, 0) + v)
        return {p: dhondt(sig, b, self.seats[p])}

    @staticmethod
    def summarize(res):
        party, blocs = {}, {b: 0 for b in BLOCS}
        for p, w in res.items():
            for k, n in w.items():
                g = group_of(k)
                party[g] = party.get(g, 0) + n
                blocs[bloc(k)] += n
        return party, blocs


def add(delta, p, k, v):
    d = delta.setdefault(p, {})
    d[k] = d.get(k, 0) + v


def main(src, tr_path, pri_path, tot_path, dst, xlsx):
    D = json.load(open(src, encoding="utf-8"))
    TRA = json.load(open(tr_path, encoding="utf-8"))
    LOCAL = TRA["local"]
    PRI = json.load(open(pri_path, encoding="utf-8"))
    TOT = [r for r in json.load(open(tot_path, encoding="utf-8")) if r["type"] == "PR"]
    names = D["meta"]["provinces"]
    S = D["sections"]
    M = Model(S, TOT)
    base = M.result()
    bparty, bblocs = M.summarize(base)
    out = {"base": {"party": bparty, "blocs": bblocs, "prov": base}, "scen": [], "names": names}
    print("base", bparty.get("PP"), bparty.get("VOX"), bparty.get("PSOE"), bblocs)

    def secmain(s, g):
        """siglas de un grupo en la sección (la más votada) o la principal de la provincia."""
        best = None
        for k, v in s["sig"].items():
            if group_of(k) == g and (best is None or v > s["sig"][best]):
                best = k
        return best or M.main[s["prov"]].get(g)

    def spread(delta, s, gcat, v):
        """reparte v votos (negativos: quita) entre las candidaturas de una categoría de las transferencias."""
        if gcat in ("PP", "PSOE", "VOX", "SALF"):
            k = secmain(s, gcat)
            if k:
                add(delta, s["prov"], k, v)
            return
        if gcat == "OTROS":
            pool = {k: x for k, x in s["sig"].items() if group_of(k) not in NACG and group_of(k) not in ("PP", "PSOE", "VOX", "SALF", "SUMAR")}
            pool["__blank"] = s["b"]
        elif gcat == "NAC":
            pool = {k: x for k, x in s["sig"].items() if group_of(k) in NACG}
        else:   # SUMAR (incluye Podemos solo si no hay otra candidatura del espacio)
            pool = {k: x for k, x in s["sig"].items() if group_of(k) == "SUMAR"} or {k: x for k, x in s["sig"].items() if group_of(k) == "PODEMOS"}
        t = sum(pool.values())
        if t <= 0:
            return
        for k, x in pool.items():
            add(delta, s["prov"], k, v * x / t)

    def record(key, title, variant, delta=None, merge=None, extra=None):
        res = M.result(delta, merge)
        party, blocs = M.summarize(res)
        changes = []
        for p in res:
            a, b = res[p], base[p]
            diff = {group_of(k): 0 for k in set(a) | set(b)}
            for k in set(a) | set(b):
                diff[group_of(k)] += a.get(k, 0) - b.get(k, 0)
            diff = {k: v for k, v in diff.items() if v}
            if diff:
                changes.append({"prov": p, "name": names[p], "diff": diff})
        moved = sum(abs(v) for p in (delta or {}).values() for k, v in p.items()) / 2 if delta else 0
        row = {"key": key, "title": title, "variant": variant, "party": party, "blocs": blocs, "changes": changes, "moved": round(moved)}
        if extra:
            row.update(extra)
        out["scen"].append(row)
        print(key, variant, "PP", party.get("PP", 0), "VOX", party.get("VOX", 0), "PSOE", party.get("PSOE", 0), "DER", blocs["DER"], "· cambios", len(changes))
        return res

    # 1 · margen de la mayoría
    steps = []
    for x in [i * 0.5 for i in range(-6, 13)]:
        delta = {}
        for p, d in M.base.items():
            valid = sum(d["sig"].values()) + d["b"]
            mv = valid * x / 100
            der = {k: v for k, v in d["sig"].items() if bloc(k) == "DER"}
            izq = {k: v for k, v in d["sig"].items() if bloc(k) == "IZQ"}
            td, ti = sum(der.values()), sum(izq.values())
            for k, v in der.items():
                add(delta, p, k, -mv * v / td)
            for k, v in izq.items():
                add(delta, p, k, mv * v / ti)
        res = M.result(delta)
        party, blocs = M.summarize(res)
        lost = [names[p] for p in res if sum(n for k, n in res[p].items() if bloc(k) == "DER") < sum(n for k, n in base[p].items() if bloc(k) == "DER")]
        steps.append({"x": x, "der": blocs["DER"], "izq": blocs["IZQ"], "naci": blocs["NACI"], "nacd": blocs["NACD"], "pp": party.get("PP", 0),
                      "vox": party.get("VOX", 0), "psoe": party.get("PSOE", 0), "lost": lost})
    out["swing"] = steps
    thr = next((s["x"] for s in steps if s["x"] > 0 and s["der"] < 176), None)
    out["swing_threshold"] = thr
    print("1 · mayoría se pierde con", thr, "puntos")

    # 2 · PP recupera votantes que se fueron a VOX
    for f in (0.25, 0.5, 1.0):
        delta = {}
        for s in S:
            L = LOCAL.get(s["id"])
            if not L:
                continue
            fl = L[0][DEST.index("VOX")] * f
            vox = secmain(s, "VOX")
            if fl and vox:
                fl = min(fl, s["sig"].get(vox, 0))
                add(delta, s["prov"], secmain(s, "PP"), fl)
                add(delta, s["prov"], vox, -fl)
        record("pp_vox", "El PP recupera votantes que se fueron a VOX", f"{int(f * 100)} %", delta)

    # 3 · SALF
    for variant in ("PP", "VOX", "origen"):
        delta = {}
        for s in S:
            salf = s["sig"].get("SALF", 0)
            if not salf:
                continue
            if variant in ("PP", "VOX"):
                add(delta, s["prov"], secmain(s, variant), salf)
                add(delta, s["prov"], "SALF", -salf)
                continue
            L = LOCAL.get(s["id"])
            col = [r[DEST.index("SALF")] for r in L] if L else None
            add(delta, s["prov"], "SALF", -salf)
            if not col or sum(col) <= 0:
                continue
            t = sum(col)
            for j, o in enumerate(ORIG):
                v = salf * col[j] / t
                if o in ("ABST", "NUEVOS") or not v:
                    continue       # vuelven a la abstención
                spread(delta, s, o, v)
        record("salf", "El voto de SALF", {"PP": "todo al PP", "VOX": "todo a VOX", "origen": "vuelve a su origen de 2023"}[variant], delta)

    # 4 · votante transversal del PSOE
    psoe23 = sum(L[1][k] for L in LOCAL.values() for k in range(len(DEST)))
    wsum = sum(L[1][0] for L in LOCAL.values())
    for k_pct in (1, 2, 3):
        K = psoe23 * k_pct / 100
        delta = {}
        for s in S:
            L = LOCAL.get(s["id"])
            if not L or not L[1][0]:
                continue
            m = K * L[1][0] / wsum
            ps = secmain(s, "PSOE")
            if not ps:
                continue
            m = min(m, s["sig"].get(ps, 0))
            add(delta, s["prov"], secmain(s, "PP"), m)
            add(delta, s["prov"], ps, -m)
        record("psoe_pp", "Más votante transversal del PSOE al PP", f"+{k_pct} % del voto PSOE 2023", delta)

    # 5 · participación de 2023
    for frac, lab in ((1.0, "participación de 2023"), (0.5, "mitad del camino")):
        delta = {}
        pool_tot, removed, voters26, voters_new, census = {}, 0, 0, 0, 0
        prov_ratio = {}
        for s in S:
            if "p" in s and s["p"]["c"]:
                r = prov_ratio.setdefault(s["prov"], [0, 0])
                r[0] += s["p"]["v"] / s["p"]["c"] * s["c"]
                r[1] += s["v"]
        for s in S:
            census += s["c"]
            voters26 += s["v"]
            if "p" in s and s["p"]["c"]:
                target = s["c"] * s["p"]["v"] / s["p"]["c"]
            else:
                r = prov_ratio.get(s["prov"])
                target = s["v"] * (r[0] / r[1]) if r and r[1] else s["v"]
            dlt = max(0.0, s["v"] - target) * frac
            if dlt <= 0:
                voters_new += s["v"]
                continue
            L = LOCAL.get(s["id"])
            pool = {}
            if L:
                for j in (ORIG.index("ABST"), ORIG.index("NUEVOS")):
                    for k, dcat in enumerate(DEST):
                        if dcat not in ("ABST", "BAJAS") and L[j][k] > 0:
                            pool[dcat] = pool.get(dcat, 0) + L[j][k]
            if not pool:     # sin matriz: composición de los votos de la sección
                for k, v in s["g"].items():
                    cat = k if k in ("PP", "PSOE", "VOX", "SUMAR", "SALF") else "NAC" if k in NACG else "OTROS"
                    pool[cat] = pool.get(cat, 0) + v
            t = sum(pool.values())
            take = min(dlt, t)
            for cat, v in pool.items():
                spread(delta, s, cat, -take * v / t)
                pool_tot[cat] = pool_tot.get(cat, 0) + take * v / t
            rest = dlt - take
            if rest > 0:
                tv = sum(s["sig"].values()) + s["b"]
                for k, v in s["sig"].items():
                    add(delta, s["prov"], k, -rest * v / tv)
                add(delta, s["prov"], "__blank", -rest * s["b"] / tv)
            removed += dlt
            voters_new += s["v"] - dlt
        record("part23", "Vuelta a la participación de 2023", lab, delta,
               extra={"turnout_before": voters26 / census * 100, "turnout_after": voters_new / census * 100, "removed": round(removed),
                      "removed_by": {k: round(v) for k, v in pool_tot.items()}})

    # 6 · unificación de la izquierda alternativa
    merge = {}
    for p, d in M.base.items():
        parts = [k for k in d["sig"] if group_of(k) in ("SUMAR", "PODEMOS")]
        if len(parts) >= 2:
            merge[p] = ("SUMAR-PODEMOS (lista unida)", parts)
    record("unidad", "Sumar/FA, sus confluencias y Podemos en una sola lista", "suma completa", None, merge)
    # variante con un 10 % de pérdida al unirse
    delta = {}
    for p, (name, parts) in merge.items():
        for k in parts:
            add(delta, p, k, -0.10 * M.base[p]["sig"].get(k, 0))
    record("unidad", "Sumar/FA, sus confluencias y Podemos en una sola lista", "con un 10 % de pérdida", delta, merge)

    # 7 · defensa
    delta = {}
    nfr = 0
    for s in S:
        valid = s["v"] - s["n"]
        if valid <= 0:
            continue
        g = sorted(s["g"].items(), key=lambda x: -x[1])
        if g and g[0][0] == "PP" and len(g) > 1 and (g[0][1] - g[1][1]) / valid * 100 < 5:
            mv = 0.02 * valid
            pp = secmain(s, "PP")
            vox = secmain(s, "VOX")
            if pp and vox:
                mv = min(mv, s["sig"].get(pp, 0))
                add(delta, s["prov"], pp, -mv)
                add(delta, s["prov"], vox, mv)
                nfr += 1
    record("defensa", "VOX gana 2 puntos al PP en las secciones frágiles", f"{nfr} secciones", delta)

    # 8 · trabajo de campo focalizado
    byid = {s["id"]: s for s in S}
    for tiers, tlab in ((("A",), "secciones A"), (("A", "B"), "secciones A y B")):
        for conv in (0.10, 0.25, 0.50):
            delta = {}
            for r in PRI["rows"]:
                if r["tier"] not in tiers:
                    continue
                s = byid.get(r["id"])
                if not s:
                    continue
                pp = secmain(s, "PP")
                vox = secmain(s, "VOX")
                ps = secmain(s, "PSOE")
                if r["rec_vox"] and vox:
                    v = min(conv * r["rec_vox"], s["sig"].get(vox, 0)); add(delta, s["prov"], pp, v); add(delta, s["prov"], vox, -v)
                if r.get("trans") and ps:
                    v = min(conv * r["trans"], s["sig"].get(ps, 0)); add(delta, s["prov"], pp, v); add(delta, s["prov"], ps, -v)
                if r["gap"]:
                    riv = max((k for k in s["sig"] if group_of(k) != "PP"), key=lambda k: s["sig"][k], default=None)
                    if riv:
                        v = min(conv * r["gap"], s["sig"][riv]); add(delta, s["prov"], pp, v); add(delta, s["prov"], riv, -v)
                ab = conv * (r["rec_abst"] + r["aff"])
                if ab:
                    add(delta, s["prov"], pp, ab)
            record("campo", "Trabajo de campo en las secciones prioritarias", f"{tlab}, conversión {int(conv * 100)} %", delta)

    # Coste del siguiente escaño y margen del último, por provincia
    def pp_seats(res, p):
        return sum(n for k, n in res[p].items() if group_of(k) == "PP")

    def der_seats(res, p):
        return sum(n for k, n in res[p].items() if bloc(k) == "DER")

    def cost(p, src, dst, metric, sign=+1, cap=None, start=None):
        """votos mínimos que hay que mover de src a dst (siglas; src None = abstención) para que metric cambie en sign."""
        b0 = metric(base if start is None else start, p)
        lo, hi = 0, cap or 400000
        if src:
            hi = min(hi, M.base[p]["sig"].get(src, 0) + (start_delta.get(p, {}).get(src, 0) if start is not None else 0))
        def ok(x):
            dp = dict(start_delta.get(p, {})) if start is not None else {}
            dp[dst] = dp.get(dst, 0) + x
            if src:
                dp[src] = dp.get(src, 0) - x
            r = M.one(p, dp)
            return (metric(r, p) - b0) * sign > 0
        if hi <= 0 or not ok(hi):
            return None
        while hi - lo > 1:
            mid = (lo + hi) // 2
            if ok(mid):
                hi = mid
            else:
                lo = mid
        return hi
    start_delta = {}
    prov = {}
    for p in sorted(M.base):
        mn = M.main[p]
        pp, vox, ps, salf = mn.get("PP"), mn.get("VOX"), mn.get("PSOE"), "SALF" if "SALF" in M.base[p]["sig"] else None
        row = {"name": names[p], "seats": M.seats[p], "pp_seats": pp_seats(base, p), "der_seats": der_seats(base, p),
               "res": {group_of(k): n for k, n in base[p].items()}}
        row["pp_from_vox"] = cost(p, vox, pp, pp_seats) if vox else None
        row["pp_from_psoe"] = cost(p, ps, pp, pp_seats) if ps else None
        row["pp_from_abst"] = cost(p, None, pp, pp_seats, cap=150000)
        row["pp_from_salf"] = cost(p, salf, pp, pp_seats) if salf else None
        row["der_from_psoe"] = cost(p, ps, pp, der_seats) if ps else None
        row["pp_risk_vox"] = cost(p, pp, vox, pp_seats, sign=-1) if vox and pp else None
        row["pp_risk_psoe"] = cost(p, pp, ps, pp_seats, sign=-1) if ps and pp else None
        row["der_risk"] = cost(p, pp, ps, der_seats, sign=-1) if ps and pp else None
        prov[p] = row
        print("coste", names[p], row["pp_seats"], "· de VOX", row["pp_from_vox"], "· del PSOE", row["pp_from_psoe"], "· riesgo VOX", row["pp_risk_vox"], flush=True)
    out["prov"] = prov

    # Curvas de rendimiento (voraz): siguientes escaños del PP sacando votos del PSOE o de VOX
    def curve(source_group, metric, n=15):
        nonlocal start_delta
        start_delta = {}
        cur = base
        pts, total = [], 0
        for _ in range(n):
            best = None
            for p in M.base:
                src = M.main[p].get(source_group)
                dstk = M.main[p].get("PP")
                if not src or not dstk:
                    continue
                c = cost(p, src, dstk, metric, start=cur)
                if c is not None and (best is None or c < best[1]):
                    best = (p, c, src, dstk)
            if not best:
                break
            p, c, src, dstk = best
            d = start_delta.setdefault(p, {})
            d[dstk] = d.get(dstk, 0) + c
            d[src] = d.get(src, 0) - c
            cur = dict(cur)
            cur.update(M.one(p, start_delta[p]))
            total += c
            pts.append({"prov": p, "name": names[p], "cost": c, "cum": total})
        start_delta = {}
        return pts
    out["curve_pp_psoe"] = curve("PSOE", pp_seats)
    out["curve_pp_vox"] = curve("VOX", pp_seats)
    out["curve_der_psoe"] = curve("PSOE", der_seats)
    print("curva PP (del PSOE)", [(x["name"], x["cost"]) for x in out["curve_pp_psoe"][:10]])
    print("curva PP (de VOX)", [(x["name"], x["cost"]) for x in out["curve_pp_vox"][:10]])

    # potencial de las secciones prioritarias en cada provincia
    pot = {}
    for r in PRI["rows"]:
        d = pot.setdefault(r["prov"], {"AB": 0, "all": 0, "trans": 0, "rec_vox": 0})
        d["all"] += r["pot"]
        d["trans"] += r.get("trans", 0)
        d["rec_vox"] += r["rec_vox"]
        if r["tier"] in ("A", "B"):
            d["AB"] += r["pot"]
    out["pot"] = pot
    json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    write_xlsx(out, xlsx)


def write_xlsx(out, path):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    wb = Workbook()
    ws = wb.active
    ws.title = "Escenarios"
    hdr = lambda w: [setattr(c, "font", Font(bold=True, color="FFFFFF")) or setattr(c, "fill", PatternFill("solid", fgColor="0E2A47")) or setattr(c, "alignment", Alignment(wrap_text=True)) for c in w[1]]
    ws.append(["Escenario", "Variante", "PP", "VOX", "SALF", "PSOE", "Sumar/FA", "Derecha", "Izquierda", "Nac. izquierda", "Nac. centro-derecha", "Otros", "Votos movidos", "Provincias que cambian"])
    hdr(ws)
    b = out["base"]
    ws.append(["Base (recuento provisional)", "", b["party"].get("PP", 0), b["party"].get("VOX", 0), b["party"].get("SALF", 0), b["party"].get("PSOE", 0), b["party"].get("SUMAR", 0)] + [b["blocs"][k] for k in BLOCS] + [0, ""])
    for r in out["scen"]:
        ws.append([r["title"], r["variant"], r["party"].get("PP", 0), r["party"].get("VOX", 0), r["party"].get("SALF", 0), r["party"].get("PSOE", 0), r["party"].get("SUMAR", 0)]
                  + [r["blocs"][k] for k in BLOCS] + [r["moved"], "; ".join(f"{c['name']} ({', '.join(f'{k} {v:+d}' for k, v in c['diff'].items())})" for c in r["changes"])])
    for j, w in enumerate([44, 30, 6, 6, 6, 6, 8, 8, 8, 10, 12, 6, 12, 100], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    s2 = wb.create_sheet("Coste por provincia")
    s2.append(["Provincia", "Escaños", "Escaños PP", "Escaños derecha", "PP +1 sacando votos de VOX", "PP +1 sacando votos del PSOE", "PP +1 desde la abstención", "PP +1 desde SALF",
               "Derecha +1 (votos del PSOE al PP)", "PP −1 si pierde votos a VOX", "PP −1 si pierde votos al PSOE", "Derecha −1 (votos del PP al PSOE)", "Votos potenciales A+B", "Votos potenciales totales"])
    hdr(s2)
    for p, r in sorted(out["prov"].items(), key=lambda kv: kv[1]["name"]):
        s2.append([r["name"], r["seats"], r["pp_seats"], r["der_seats"], r["pp_from_vox"], r["pp_from_psoe"], r["pp_from_abst"], r["pp_from_salf"], r["der_from_psoe"],
                   r["pp_risk_vox"], r["pp_risk_psoe"], r["der_risk"], round(out["pot"].get(p, {}).get("AB", 0)), round(out["pot"].get(p, {}).get("all", 0))])
    for j in range(1, 15):
        s2.column_dimensions[get_column_letter(j)].width = 14 if j > 1 else 22
    s3 = wb.create_sheet("Margen de la mayoría")
    s3.append(["Puntos de la derecha a la izquierda", "Derecha", "Izquierda", "Nac. izquierda", "Nac. centro-derecha", "PP", "VOX", "PSOE", "Provincias donde pierde escaño la derecha"])
    hdr(s3)
    for r in out["swing"]:
        s3.append([r["x"], r["der"], r["izq"], r["naci"], r["nacd"], r["pp"], r["vox"], r["psoe"], ", ".join(r["lost"])])
    s3.column_dimensions["I"].width = 90
    s4 = wb.create_sheet("Curvas de rendimiento")
    s4.append(["Orden", "PP (votos del PSOE): provincia", "Votos", "Acumulado", "PP (votos de VOX): provincia", "Votos", "Acumulado", "Derecha (votos del PSOE): provincia", "Votos", "Acumulado"])
    hdr(s4)
    for i in range(max(len(out["curve_pp_psoe"]), len(out["curve_pp_vox"]), len(out["curve_der_psoe"]))):
        row = [i + 1]
        for c in (out["curve_pp_psoe"], out["curve_pp_vox"], out["curve_der_psoe"]):
            row += [c[i]["name"], c[i]["cost"], c[i]["cum"]] if i < len(c) else ["", "", ""]
        s4.append(row)
    for j in range(1, 11):
        s4.column_dimensions[get_column_letter(j)].width = 18
    s5 = wb.create_sheet("Metodología")
    for line in __doc__.strip().splitlines():
        s5.append([line])
    s5.column_dimensions["A"].width = 120
    wb.save(path)


if __name__ == "__main__":
    main(*sys.argv[1:7])
