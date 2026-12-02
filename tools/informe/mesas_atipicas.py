"""Detección de mesas atípicas en el recuento provisional (uso interno).

Señala mesas cuyo resultado conviene revisar en el escrutinio general. No prueba
irregularidades: marca resultados estadísticamente improbables o incoherentes que
suelen deberse a errores al transcribir el acta.

Pruebas, de más a menos grave:
  A1  Aritmética del acta: votos a candidaturas + blancos + nulos ≠ votantes; votantes > censo.
  A2  Posible intercambio de votos entre dos candidaturas: una tiene muchos más votos y otra
      muchos menos de lo esperado por las demás mesas de su sección, en cantidades parecidas.
  A3  Cero sospechoso: una candidatura con al menos un 12 % en el resto de la sección no
      obtiene ningún voto en una mesa con 100 o más votos válidos.
  A4  Avance de las 18:00 mayor que la participación final de la mesa.
  M1  Voto a una candidatura muy distinto del de las otras mesas de su sección
      (más de 12 puntos y desviación tipificada ajustada por sobredispersión mayor de 5).
  M2  Participación muy distinta de la del resto de la sección (más de 15 puntos, z > 5).
  M3  Nulos o blancos anómalos: más del 5 % y más de 4 veces la mediana provincial, con al menos 15.
  M4  Variación frente a 2023 en la misma mesa (misma letra, censo parecido) muy distinta de la de
      las otras mesas de la sección (más de 15 puntos, z robusta > 5).
  B1  Sección de mesa única con un cambio frente a 2023 extremo respecto al de su provincia
      (más de 20 puntos y z robusta > 6).

    python tools/informe/mesas_atipicas.py carpeta_mesas_2026 espana.json totales26.json salida.json salida.xlsx
"""

import json
import math
import os
import statistics
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
from elecciones import ine, mesas  # noqa: E402
from elecciones.parties import group_of  # noqa: E402

SEV = {"A1": 3, "A2": 3, "A3": 3, "A4": 2, "M1": 2, "M2": 2, "M3": 2, "M4": 2, "B1": 1}
LABEL = {
    "A1": "Aritmética del acta incoherente", "A2": "Posible intercambio de votos entre candidaturas",
    "A3": "Cero votos sospechoso", "A4": "Avance de las 18:00 mayor que la participación final",
    "M1": "Voto a una candidatura muy distinto del resto de la sección", "M2": "Participación muy distinta del resto de la sección",
    "M3": "Nulos o blancos anómalos", "M4": "Cambio frente a 2023 muy distinto del resto de la sección",
    "B1": "Cambio frente a 2023 extremo (sección de mesa única)",
}


def mad_z(x, xs):
    med = statistics.median(xs)
    mad = statistics.median([abs(v - med) for v in xs]) or 1e-9
    return (x - med) / (1.4826 * mad), med


def main(mesas_dir, espana, totales, dst_json, dst_xlsx):
    E = json.load(open(espana, encoding="utf-8"))
    T = {r["prov"]: r for r in json.load(open(totales, encoding="utf-8")) if r["type"] == "PR"}
    mname = {k[:5]: m["cur"]["n"] for k, m in E["munis"].items()}
    pname = {t["prov"]: t["n"] for k, t in E["t26"].items() if k.startswith("PR")}
    flags, stats = [], {}
    for n in range(1, 53):
        prov = "%02d" % n
        esc = [m for m in mesas.parse_escrutinio(open(os.path.join(mesas_dir, f"getEscrutinio_{prov}.csv"), encoding="utf-8").read())
               if m["census_counted"] >= m["census"]]
        av = mesas.parse_avances(open(os.path.join(mesas_dir, f"getAvances_{prov}.csv"), encoding="utf-8").read())
        prev = ine.mesas_2023(prov)
        for m in esc:
            m["cusec"] = m["prov"] + m["muni"] + m["district"] + m["section"]
            m["valid"] = m["voters"] - m["null"]
            m["sig"] = {}
            for p in m["parties"]:
                if p["votes"] or True:
                    m["sig"][p["siglas"]] = m["sig"].get(p["siglas"], 0) + p["votes"]
        tv = sum(m["valid"] for m in esc) or 1
        pshare = {}
        for m in esc:
            for k, v in m["sig"].items():
                pshare[k] = pshare.get(k, 0) + v / tv
        # medianas provinciales de nulos y blancos
        med_null = statistics.median([m["null"] / m["voters"] for m in esc if m["voters"]])
        med_blank = statistics.median([m["blank"] / m["valid"] for m in esc if m["valid"]])
        secs = {}
        for m in esc:
            secs.setdefault(m["cusec"], []).append(m)

        def add(m, code, detail, votes=0, parties=(), own=None, delta=None):
            flags.append({"own": own, "delta": delta or {}, "prov": prov, "pname": pname[prov], "muni": m["prov"] + m["muni"], "mname": mname.get(m["prov"] + m["muni"], m["muni"]),
                          "mesa": f'{m["district"]}-{m["section"]}-{m["mesa"]}', "cusec": m["cusec"], "census": m["census"], "voters": m["voters"],
                          "code": code, "sev": SEV[code], "label": LABEL[code], "detail": detail, "votes": int(round(votes)), "parties": list(parties)})

        # A1 · aritmética
        for m in esc:
            s = sum(m["sig"].values())
            if s + m["blank"] + m["null"] != m["voters"]:
                add(m, "A1", f"Candidaturas {s} + blancos {m['blank']} + nulos {m['null']} ≠ votantes {m['voters']}", abs(s + m["blank"] + m["null"] - m["voters"]))
            if m["voters"] > m["census"]:
                add(m, "A1", f"Votantes {m['voters']} > censo {m['census']}", m["voters"] - m["census"])
        # A4 · avances
        for m in esc:
            a = av.get((m["muni"], m["district"], m["section"], m["mesa"]))
            if not a or not m["census"]:
                continue
            fin = m["voters"] / m["census"] * 100
            a2 = a["avances"][1]
            if a2 and a2["pct"] / 100 > fin + 1:
                SEV["A4"] = 2
                add(m, "A4", f"Avance 18:00 {a2['pct'] / 100:.1f} % > participación final {fin:.1f} %",
                    a2["pct"] / 10000 * m["census"] - m["voters"])
        # M3 · nulos y blancos
        for m in esc:
            if m["voters"] and m["null"] >= 15 and m["null"] / m["voters"] > max(0.05, 4 * med_null):
                add(m, "M3", f"Nulos {m['null']} ({m['null'] / m['voters'] * 100:.1f} %; mediana provincial {med_null * 100:.1f} %)", m["null"] - med_null * m["voters"])
            if m["valid"] and m["blank"] >= 15 and m["blank"] / m["valid"] > max(0.05, 4 * med_blank):
                add(m, "M3", f"Blancos {m['blank']} ({m['blank'] / m['valid'] * 100:.1f} %; mediana provincial {med_blank * 100:.1f} %)", m["blank"] - med_blank * m["valid"])
        # Comparaciones dentro de la sección (A2, A3, M1, M2): z ajustada por sobredispersión
        zs = []
        cand = []
        for cusec, ms in secs.items():
            if len(ms) < 2:
                continue
            for m in ms:
                sib = [x for x in ms if x is not m]
                sv = sum(x["valid"] for x in sib)
                if sv < 100 or m["valid"] < 50:
                    continue
                sv_sig = {}
                for x in sib:
                    for k, v in x["sig"].items():
                        sv_sig[k] = sv_sig.get(k, 0) + v
                for k in set(sv_sig) | set(m["sig"]):
                    p = sv_sig.get(k, 0) / sv
                    if p < 0.02 and m["sig"].get(k, 0) / m["valid"] < 0.05:
                        continue
                    p = max(p, 0.005)   # una candidatura casi ausente en el resto también puede dispararse en una mesa
                    exp = m["valid"] * p
                    z = (m["sig"].get(k, 0) - exp) / math.sqrt(max(1e-9, m["valid"] * p * (1 - p)))
                    zs.append(z * z)
                    cand.append((m, k, p, exp, z))
                sc = sum(x["census"] for x in sib)
                if sc and m["census"] >= 50:
                    q = sum(x["voters"] for x in sib) / sc
                    z = (m["voters"] - m["census"] * q) / math.sqrt(max(1e-9, m["census"] * q * (1 - q)))
                    cand.append((m, "__part", q, m["census"] * q, z))
        phi = statistics.median(zs) / 0.455 if zs else 1.0   # mediana de chi2(1) = 0,455
        k_adj = math.sqrt(max(1.0, phi))
        pm23 = prev.get("mesas", {})

        def dev23(m, key):
            """Diferencia de 2023 entre esta mesa y el resto de su sección (misma letra y censo parecido).
            key: grupo de candidatura o "__part". None si no se puede calcular."""
            sec = pm23.get(m["cusec"], {})
            me = sec.get(m["mesa"])
            if not me or abs(m["census"] / max(1, me["c"]) - 1) > 0.15:
                return None
            sib = [r for k2, r in sec.items() if k2 != m["mesa"]]
            if not sib:
                return None
            if key == "__part":
                c = sum(r["c"] for r in sib)
                return (me["v"] / me["c"] - sum(r["v"] for r in sib) / c) * 100 if c and me["c"] else None
            v_me, v_sib = me["v"] - me["n"], sum(r["v"] - r["n"] for r in sib)
            if v_me < 30 or v_sib < 30:
                return None
            return (me["g"].get(key, 0) / v_me - sum(r["g"].get(key, 0) for r in sib) / v_sib) * 100

        def structural(m, key, diff):
            d = dev23(m, key)
            return d is not None and d * diff > 0 and abs(d) >= 0.5 * abs(diff)
        stats_struct = 0
        by_mesa = {}
        for m, k, p, exp, z in cand:
            za = z / k_adj
            if k == "__part":
                diff = (m["voters"] / m["census"] - p) * 100
                if abs(za) > 5 and abs(diff) > 15:
                    if structural(m, "__part", diff):
                        stats_struct += 1
                        continue
                    add(m, "M2", f"Participación {m['voters'] / m['census'] * 100:.1f} % frente a {p * 100:.1f} % en el resto de la sección", abs(m["voters"] - exp))
                continue
            obs = m["sig"].get(k, 0)
            diff = (obs / m["valid"] - p) * 100
            minor = pshare.get(k, 0) < 0.02
            if minor and diff < 0:
                continue   # déficit de un partido minoritario: es el reflejo de un exceso en otra mesa
            if p >= 0.12 and obs == 0 and m["valid"] >= 100:
                add(m, "A3", f"{k}: 0 votos; {p * 100:.1f} % en el resto de la sección (esperados ≈ {exp:.0f})", exp, [k], own=pshare.get(k, 0), delta={k: exp})
                continue
            if abs(za) > 5 and abs(diff) > 12:
                if structural(m, group_of(k), diff):
                    stats_struct += 1
                    continue
                by_mesa.setdefault(id(m), (m, []))[1].append((k, obs, exp, diff, za))
        for m, devs in by_mesa.values():
            ups = [d for d in devs if d[3] > 0]
            downs = [d for d in devs if d[3] < 0]
            swapped = set()
            for u in sorted(ups, key=lambda d: -(d[1] - d[2])):
                for dn in sorted(downs, key=lambda d: d[1] - d[2]):
                    exc, dfc = u[1] - u[2], dn[2] - dn[1]
                    if dn[0] in swapped or u[0] in swapped or dfc <= 0:
                        continue
                    if 0.6 <= exc / dfc <= 1.6:
                        add(m, "A2", f"{u[0]} {u[1]} votos (esperados ≈ {u[2]:.0f}) y {dn[0]} {dn[1]} (esperados ≈ {dn[2]:.0f})", (exc + dfc) / 2, [u[0], dn[0]],
                            delta={u[0]: u[2] - u[1], dn[0]: dn[2] - dn[1]})
                        swapped |= {u[0], dn[0]}
                        break
            for d in devs:
                if d[0] in swapped:
                    continue
                add(m, "M1", f"{d[0]} {d[1]} votos, {d[1] / m['valid'] * 100:.1f} % frente a {d[1] / m['valid'] * 100 - d[3]:.1f} % en el resto de la sección", abs(d[1] - d[2]), [d[0]],
                    delta={d[0]: d[2] - d[1]})
        # M4 y B1 · cambio frente a 2023
        pm = prev.get("mesas", {})
        changes = []
        for cusec, ms in secs.items():
            p23 = pm.get(cusec, {})
            for m in ms:
                r = p23.get(m["mesa"])
                if not r or not ine.comparable(m["census"], r["c"]) or abs(m["census"] / r["c"] - 1) > 0.10:
                    continue
                v23 = r["v"] - r["n"]
                if v23 < 50 or m["valid"] < 50:
                    continue
                g26 = {}
                for k, v in m["sig"].items():
                    g26[group_of(k)] = g26.get(group_of(k), 0) + v
                for g in ("PP", "PSOE", "VOX"):
                    changes.append((m, g, g26.get(g, 0) / m["valid"] * 100 - r["g"].get(g, 0) / v23 * 100))
        prov_d = {g: [c[2] for c in changes if c[1] == g] for g in ("PP", "PSOE", "VOX")}
        sec_d = {}
        for m, g, d in changes:
            sec_d.setdefault((m["cusec"], g), []).append((m, d))
        for (cusec, g), lst in sec_d.items():
            if len(lst) >= 2:
                for m, d in lst:
                    others = [x[1] for x in lst if x[0] is not m]
                    ref = sum(others) / len(others)
                    if abs(d - ref) > 15 and len(prov_d[g]) > 30:
                        z, _ = mad_z(d - ref, [a - b for a, b in zip(prov_d[g], prov_d[g][1:] + prov_d[g][:1])])
                        if abs(z) > 5:
                            add(m, "M4", f"{g}: {d:+.1f} pts frente a 2023 en esta mesa y {ref:+.1f} en el resto de la sección", abs(d - ref) * m["valid"] / 100, [g],
                                own=abs(d - statistics.median(prov_d[g])))
            elif len(secs[cusec]) == 1 and len(prov_d[g]) > 30:
                m, d = lst[0]
                z, med = mad_z(d, prov_d[g])
                if abs(z) > 6 and abs(d - med) > 20:
                    add(m, "B1", f"{g}: {d:+.1f} pts frente a 2023 (mediana provincial {med:+.1f})", abs(d - med) * m["valid"] / 100, [g], own=abs(d - med))
        # distancia de cada mesa al resto de su municipio (para elegir la mesa probablemente errónea)
        munis = {}
        for m in esc:
            munis.setdefault(m["prov"] + m["muni"], []).append(m)
        flagged = {f["cusec"] for f in flags if f["prov"] == prov}
        dist = {}
        for cusec in flagged:
            ms = secs.get(cusec, [])
            rest = [x for x in munis.get(cusec[:5], []) if x["cusec"] != cusec]
            rv = sum(x["valid"] for x in rest)
            if len(ms) < 2 or rv < 300:
                continue
            ref = {}
            for x in rest:
                for k, v in x["sig"].items():
                    ref[k] = ref.get(k, 0) + v / rv
            for m in ms:
                if m["valid"]:
                    keys = set(ref) | set(m["sig"])
                    dist[(cusec, f'{m["district"]}-{m["section"]}-{m["mesa"]}')] = sum(abs(m["sig"].get(k, 0) / m["valid"] - ref.get(k, 0)) for k in keys) * 50
        for f in flags:
            if f["prov"] == prov:
                f["dmuni"] = dist.get((f["cusec"], f["mesa"]))
        stats[prov] = {"structural": stats_struct, "mesas": len(esc), "phi": phi, "med_null": med_null, "med_blank": med_blank}
        print(prov, pname[prov], len(esc), "mesas · sobredispersión", round(phi, 2), "·", sum(1 for f in flags if f["prov"] == prov), "avisos", flush=True)

    # gravedad del avance según su tamaño: menos de 25 votantes de diferencia, baja
    for f in flags:
        if f["code"] == "A4":
            f["sev"] = 2 if f["votes"] >= 25 else 1
    cases = build_cases(flags)
    # relevancia para el último escaño
    seat = {}
    for prov, r in T.items():
        sig = {p["code"]: p["siglas"] for p in r["parties"]}
        seats_of = {p["siglas"]: p["seats"] for p in r["parties"]}
        a, b = sig.get(r["cod_ultima"]), sig.get(r["cod_proxima"])
        cs = [c for c in cases if c["prov"] == prov and c["code"] != "A4"]
        inv = sum(c["votes"] for c in cs if any(x in c["parties"] for x in (a, b, group_of(a or ""), group_of(b or ""))))
        allv = sum(c["votes"] for c in cs if c["sev"] >= 2)
        da = sum(c["delta"].get(a, 0) for c in cs)
        db = sum(c["delta"].get(b, 0) for c in cs)
        sa, sb = seats_of.get(a, 1) or 1, seats_of.get(b, 0)
        margin = r["votos_faltantes"]
        new_margin = margin + da * (sb + 1) / sa - db if margin else None
        seat[prov] = {"ultima": a, "proxima": b, "margin": margin, "votes_parties": inv, "votes_all": allv,
                      "delta_a": da, "delta_b": db, "new_margin": round(new_margin) if new_margin is not None else None,
                      "relevant": bool(margin) and (inv >= 0.5 * margin or (new_margin is not None and new_margin < 0.6 * margin))}
    out = {"flags": flags, "cases": cases, "stats": stats, "seat": seat, "labels": LABEL, "sev": SEV, "provinces": pname}
    json.dump(out, open(dst_json, "w", encoding="utf-8"), ensure_ascii=False)
    write_xlsx(out, dst_xlsx)
    print("avisos:", len(flags), {c: sum(1 for f in flags if f["code"] == c) for c in LABEL})
    print("casos:", len(cases), {c: sum(1 for x in cases if x["code"] == c) for c in LABEL}, "alta", sum(1 for x in cases if x["sev"] == 3))


PRIORITY = ["A1", "A2", "A3", "M1", "M2", "M4", "M3", "B1", "A4"]


def build_cases(flags):
    """Agrupa los avisos de una misma sección en un caso y señala la mesa probablemente errónea.

    En una sección de dos mesas, una anomalía aparece en las dos, porque cada una se compara
    con la otra. Se considera errónea la mesa con el cero sospechoso o, si no lo hay, la que
    más se aparta de su propio resultado de 2023 (pruebas M4/B1).
    """
    by = {}
    for f in flags:
        key = (f["cusec"], "A4" if f["code"] == "A4" else "X", f["mesa"] if f["code"] in ("A4", "M3") else "")
        by.setdefault(key, []).append(f)
    cases = []
    for (cusec, kind, _), fl in by.items():
        fl.sort(key=lambda f: (PRIORITY.index(f["code"]), -f["votes"]))
        main = fl[0]
        mesas_in = sorted({f["mesa"] for f in fl})
        likely = None
        zero = [f for f in fl if f["code"] == "A3"]
        hist = [f for f in fl if f["code"] in ("M4", "B1")]
        if zero:
            likely = max(zero, key=lambda f: f.get("own") or 0)["mesa"]   # el cero del partido con más peso
        elif hist and any(f.get("own") is not None for f in hist):
            likely = max(hist, key=lambda f: f.get("own") or 0)["mesa"]
        elif len(mesas_in) == 1:
            likely = mesas_in[0]
        else:
            dm = {}
            for f in fl:
                if f.get("dmuni") is not None:
                    dm[f["mesa"]] = f["dmuni"]
            if len(dm) >= 2:
                srt = sorted(dm.items(), key=lambda x: -x[1])
                if srt[0][1] >= 1.8 * max(srt[1][1], 1):
                    likely = srt[0][0]
        parties = sorted({p for f in fl for p in f["parties"]})
        delta = {}
        for f in fl:
            if likely and f["mesa"] == likely:
                for k, v in (f.get("delta") or {}).items():
                    if abs(v) > abs(delta.get(k, 0)):
                        delta[k] = v
        cases.append({**{k: main[k] for k in ("prov", "pname", "muni", "mname", "cusec", "census", "voters")},
                      "code": main["code"], "label": main["label"], "sev": max(f["sev"] for f in fl),
                      "detail": main["detail"], "votes": max(f["votes"] for f in fl), "parties": parties,
                      "mesas": mesas_in, "likely": likely, "delta": {k: round(v) for k, v in delta.items()}, "tests": sorted({f["code"] for f in fl}, key=PRIORITY.index),
                      "details": [f"{f['mesa']}: {f['detail']}" for f in fl[:4]]})
    cases.sort(key=lambda c: (-c["sev"], -c["votes"]))
    return cases


def write_xlsx(out, path):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    wb = Workbook()
    wc = wb.active
    wc.title = "Casos a revisar"
    wc["A1"] = "Casos a revisar en el escrutinio general · Generales 29N 2026 (Congreso)"
    wc["A1"].font = Font(bold=True, size=14, color="0E2A47")
    wc["A2"] = "Un caso agrupa los avisos de una misma sección. «Mesa probable»: la que con más probabilidad contiene el error (por un cero sospechoso o por su historial de 2023)."
    wc["A2"].font = Font(italic=True, size=9, color="555555")
    HC = ["Gravedad", "Provincia", "Municipio", "Sección (INE)", "Mesas afectadas", "Mesa probable", "Tipo principal", "Pruebas", "Detalle", "Votos en cuestión", "Candidaturas"]
    for j, h in enumerate(HC, 1):
        c = wc.cell(4, j, h); c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="0E2A47")
    sevn = {3: "Alta", 2: "Media", 1: "Baja"}
    fil = {3: "FCE7E1", 2: "FFF4D6", 1: "EEF3F9"}
    for i, c in enumerate(out["cases"], 5):
        vals = [sevn[c["sev"]], c["pname"], c["mname"], c["cusec"], ", ".join(c["mesas"]), c["likely"] or "Una de las mesas", c["label"],
                ", ".join(c["tests"]), " | ".join(c["details"]), c["votes"], ", ".join(c["parties"])]
        for j, v in enumerate(vals, 1):
            cell = wc.cell(i, j, v)
            if j == 1:
                cell.fill = PatternFill("solid", fgColor=fil[c["sev"]])
    for j, w in enumerate([9, 18, 24, 13, 22, 14, 40, 14, 90, 10, 24], 1):
        wc.column_dimensions[get_column_letter(j)].width = w
    wc.freeze_panes = "C5"
    wc.auto_filter.ref = f"A4:K{4 + len(out['cases'])}"
    ws = wb.create_sheet("Todos los avisos")
    ws["A1"] = "Mesas atípicas del recuento provisional · Generales 29N 2026 (Congreso)"
    ws["A1"].font = Font(bold=True, size=14, color="0E2A47")
    ws["A2"] = "Resultados improbables o incoherentes que conviene revisar en el escrutinio general. No implican irregularidad: la mayoría son errores de transcripción."
    ws["A2"].font = Font(italic=True, size=9, color="555555")
    H = ["Gravedad", "Provincia", "Municipio", "Mesa (distrito-sección-mesa)", "Código INE sección", "Prueba", "Descripción", "Detalle", "Votos en cuestión", "Censo", "Votantes", "Último escaño en la provincia", "Margen del último escaño"]
    for j, h in enumerate(H, 1):
        c = ws.cell(4, j, h); c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="0E2A47")
        c.alignment = Alignment(wrap_text=True, vertical="center")
    sevname = {3: "Alta", 2: "Media", 1: "Baja"}
    fill = {3: "FCE7E1", 2: "FFF4D6", 1: "EEF3F9"}
    rows = sorted(out["flags"], key=lambda f: (-f["sev"], f["pname"], -f["votes"]))
    for i, f in enumerate(rows, 5):
        s = out["seat"].get(f["prov"], {})
        vals = [sevname[f["sev"]], f["pname"], f["mname"], f["mesa"], f["cusec"], f["code"], f["label"], f["detail"], f["votes"], f["census"], f["voters"],
                f"{s.get('ultima')} (siguiente: {s.get('proxima')})", s.get("margin")]
        for j, v in enumerate(vals, 1):
            c = ws.cell(i, j, v)
            if j == 1:
                c.fill = PatternFill("solid", fgColor=fill[f["sev"]])
    for j, w in enumerate([9, 18, 24, 16, 14, 7, 38, 62, 10, 8, 9, 34, 10], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = "C5"
    ws.auto_filter.ref = f"A4:{get_column_letter(len(H))}{4 + len(rows)}"
    s2 = wb.create_sheet("Resumen por provincia")
    s2.append(["Provincia", "Mesas", "Casos alta", "Casos media", "Casos baja", "Votos en cuestión (alta y media)", "Último escaño", "Siguiente", "Margen", "Votos en cuestión de esas candidaturas", "Corrección estimada último escaño", "Corrección estimada siguiente", "Margen tras corregir (estimado)", "¿Puede afectar al último escaño?"])
    for c in s2[1]:
        c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="0E2A47"); c.alignment = Alignment(wrap_text=True)
    for prov in sorted(out["provinces"], key=lambda p: out["provinces"][p]):
        fl = [c for c in out["cases"] if c["prov"] == prov]
        s = out["seat"][prov]
        s2.append([out["provinces"][prov], out["stats"][prov]["mesas"], sum(f["sev"] == 3 for f in fl), sum(f["sev"] == 2 for f in fl), sum(f["sev"] == 1 for f in fl),
                   s["votes_all"], s["ultima"], s["proxima"], s["margin"], s["votes_parties"], s["delta_a"], s["delta_b"], s["new_margin"], "Revisar con prioridad" if s["relevant"] else "No"])
    for j, w in enumerate([22, 8, 10, 10, 10, 14, 16, 16, 9, 16, 14, 14, 14, 20], 1):
        s2.column_dimensions[get_column_letter(j)].width = w
    s3 = wb.create_sheet("Pruebas")
    s3.append(["Código", "Prueba", "Gravedad"])
    for k, v in out["labels"].items():
        s3.append([k, v, sevname[out["sev"][k]]])
    s3.column_dimensions["B"].width = 70
    wb.save(path)


if __name__ == "__main__":
    main(*sys.argv[1:6])
