"""Lista priorizada de secciones censales para el trabajo de campo del PP (uso interno).

Para cada sección se estima cuántos votos podría ganar el PP con trabajo de campo, sumando
tres bolsas (todas en votos):

  1. Recuperación: votantes del PP en 2023 que en 2026 se fueron a VOX, a SALF o a la abstención,
     según las transferencias estimadas en la sección (tools/informe/transferencias.py).
     Se cuenta la mitad: no todos son recuperables.
  2. Brecha de perfil: votos que el PP obtiene por debajo de lo que predice el perfil
     sociodemográfico de la sección (modelo del informe). Se cuenta la mitad si el PP ha perdido
     más de un punto frente a 2023 y solo un 20 % si no (brecha estructural: candidaturas locales,
     comunidades con voto muy propio) o un 10 % si el PP queda más de 18 puntos por debajo de su
     perfil, con un máximo del 15 % de los votos válidos.
  3. Votante transversal del PSOE: votantes del PSOE en 2026 multiplicados por la tasa de paso
     PSOE → PP estimada en la propia sección (máximo 30 %); se cuenta la mitad. Es la bolsa de
     persuasión en las secciones donde ese trasvase ya se ha producido.
  4. Abstención afín: abstencionistas de 2026 multiplicados por el voto al PP que predice el
     perfil de la sección, con solo un 3 % de probabilidad de movilización: la participación
     de 2026 (79,5 % de los residentes) está en máximos y apenas tiene margen para subir.

La suma («votos potenciales») se multiplica por 1,3 en las provincias donde el PP disputa el
último escaño por menos de 3.000 votos y por 1,2 en las secciones bisagra (el PP es segundo a
menos de 5 puntos). Las secciones se ordenan por esa puntuación y se clasifican en:
  A · prioridad máxima (las 1.000 primeras de España), B (las 3.000 siguientes), C (resto con
  al menos 40 votos potenciales).
El tipo de acción recomendada sale de la bolsa dominante y de la competencia en la sección.

    python tools/informe/secciones_prioritarias.py secciones.json analisis_secciones.json transferencias.json totales26.json salida.json salida.xlsx
"""

import json
import sys

LOCAL = {}

ACTIONS = {
    "recuperar_vox": "Recuperar voto que se fue a VOX o SALF",
    "movilizar": "Movilizar al votante propio y a la abstención afín",
    "disputar_psoe": "Disputar al PSOE: persuadir al votante socialista transversal",
    "ampliar": "Ampliar: el PP rinde por debajo de su perfil",
    "defender": "Defender: el PP gana por menos de 5 puntos",
}


NO_MATRIX = {"51", "52"}   # Ceuta y Melilla: pocas secciones y cambios de participación extremos


def main(src, der_path, tr_path, tot_path, dst, xlsx, atip=None):
    D = json.load(open(src, encoding="utf-8"))
    DER = json.load(open(der_path, encoding="utf-8"))
    TRALL = json.load(open(tr_path, encoding="utf-8"))
    TR = TRALL["sections"]
    global LOCAL
    LOCAL = TRALL.get("local", {})
    TOT = [r for r in json.load(open(tot_path, encoding="utf-8")) if r["type"] == "PR"]
    meta = D["meta"]
    # provincias con último escaño en disputa del PP por menos de 3.000 votos
    seat = {}
    for r in TOT:
        sig = {p["code"]: p["siglas"] for p in r["parties"]}
        a, b = sig.get(r["cod_ultima"], ""), sig.get(r["cod_proxima"], "")
        if r["votos_faltantes"] and r["votos_faltantes"] < 3000 and ("PP" in (a, b) or "UPN-PP" in (a, b)):
            seat[r["prov"]] = {"ultima": a, "proxima": b, "margin": r["votos_faltantes"], "pp_holds": a in ("PP", "UPN-PP")}
    # Provincias donde VOX no tuvo votos en 2023: el voto PP → VOX de 2026 es voto prestado que vuelve
    # a su partido, no una fuga recuperable; pesa un 15 % en vez de un 50 %.
    vox23 = {}
    for s in D["sections"]:
        if "p" in s:
            vox23[s["prov"]] = vox23.get(s["prov"], 0) + s["p"]["g"].get("VOX", 0)
    NOVOX23 = {p for p, v in vox23.items() if v == 0}
    # Secciones con una mesa a revisar (gravedad media o alta, mesas_atipicas.py): su resultado puede cambiar
    # en el escrutinio general, así que se dejan fuera de la lista hasta que se confirme.
    review = {c["cusec"] for c in json.load(open(atip, encoding="utf-8"))["cases"] if c["sev"] >= 2} if atip else set()
    rows = []
    for s in D["sections"]:
        valid = s["v"] - s["n"]
        if valid <= 0:
            continue
        g = dict(s["g"])
        pp = g.get("PP", 0)
        d = DER.get(s["id"], {})
        t = TR.get(s["id"])
        if s["prov"] in NO_MATRIX:
            t = None   # matriz de transferencias no fiable: solo cuentan la brecha de perfil y la abstención afín
        w_vox = 0.15 if s["prov"] in NOVOX23 else 0.5
        ordered = sorted(g.items(), key=lambda x: -x[1])
        first, second = ordered[0], ordered[1] if len(ordered) > 1 else ("", 0)
        pp_rank = [k for k, _ in ordered].index("PP") + 1 if "PP" in g else 99
        lead = (first[1] - second[1]) / valid * 100
        gap_to_first = (first[1] - pp) / valid * 100 if first[0] != "PP" else 0
        swing = pp_rank == 2 and gap_to_first < 5
        fragile = first[0] == "PP" and lead < 5
        rec = (0.5 * t["pp_abst"] + w_vox * (t["pp_vox"] + t["pp_salf"])) if t else 0
        pred = d.get("pred")
        share = pp / valid * 100
        dpp = (share - s["p"]["g"].get("PP", 0) / (s["p"]["v"] - s["p"]["n"]) * 100) if "p" in s and s["p"]["v"] - s["p"]["n"] > 0 else None
        # la brecha que ya existía en 2023 (el PP no ha perdido) es estructural: pesa menos
        w_gap = 0.5 if dpp is not None and dpp < -1 and s["prov"] not in NOVOX23 else 0.2
        if pred is not None and pred - share > 18:
            w_gap = 0.1   # desvío enorme: el perfil no describe a esta comunidad (voto identitario o local)
        gap = min(w_gap * max(0.0, (pred - share)) / 100 * valid, 0.15 * valid) if pred is not None else 0
        abst = s["c"] - s["v"]
        aff = 0.03 * abst * max(0.0, (pred if pred is not None else share)) / 100
        psoe26 = sum(v for k, v in s.get("sig", {}).items() if "PSOE" in k or k == "PSC")
        rate = 0.0
        if t and LOCAL.get(s["id"]):
            row = LOCAL[s["id"]][1]                      # fila PSOE 2023 de la matriz local
            rate = min(0.30, t["psoe_pp"] / sum(row)) if sum(row) else 0.0
        trans = 0.5 * rate * psoe26
        pot = rec + gap + aff + trans
        factor = (1.3 if s["prov"] in seat else 1.0) * (1.2 if swing else 1.0)
        score = pot * factor
        comps = {"recuperar_vox": w_vox * ((t["pp_vox"] + t["pp_salf"]) if t else 0), "movilizar": 0.5 * (t["pp_abst"] if t else 0) + aff,
                 "ampliar": gap, "disputar_psoe": trans}
        action = max(comps, key=comps.get)
        if swing and first[0] == "PSOE":
            action = "disputar_psoe"
        elif fragile:
            action = "defender"
        i24 = s.get("i24") or {}
        rows.append({
            "id": s["id"], "prov": s["prov"], "pname": meta["provinces"][s["prov"]], "ccaa": meta["ccaa"][s["prov"]][1],
            "muni": s["mname"], "barrio": s.get("barrio"), "dist": s.get("dist"), "sec": s["id"][5:7] + "-" + s["id"][7:],
            "census": s["c"], "part": s["v"] / s["c"] * 100 if s["c"] else None, "pp": share, "pred": pred,
            "dpp": dpp,
            "first": first[0], "second": second[0], "pp_rank": pp_rank, "gap_first": gap_to_first, "lead": lead if first[0] == "PP" else None,
            "renta": i24.get("renta_persona"), "edad": i24.get("edad_media"), "typ": d.get("typ"), "urb": d.get("urb"),
            "rec": rec, "rec_vox": comps["recuperar_vox"], "rec_abst": 0.5 * (t["pp_abst"] if t else 0), "gap": gap, "aff": aff, "trans": trans,
            "pot": pot, "score": score, "swing": swing, "fragile": fragile, "seat": s["prov"] in seat, "action": action, "cmp": bool(t), "review": s["id"] in review,
        })
    rows.sort(key=lambda r: (r["review"], -r["score"]))
    for i, r in enumerate(rows, 1):
        r["rank"] = i
        r["tier"] = "" if r["review"] else "A" if i <= 1000 else "B" if i <= 4000 else "C" if r["pot"] >= 40 else ""
    byp = {}
    for r in rows:
        byp.setdefault(r["prov"], []).append(r)
    for lst in byp.values():
        for i, r in enumerate(lst, 1):
            r["rank_prov"] = i
    summ = {}
    for p, lst in byp.items():
        summ[p] = {"name": meta["provinces"][p], "A": sum(r["tier"] == "A" for r in lst), "B": sum(r["tier"] == "B" for r in lst),
                   "C": sum(r["tier"] == "C" for r in lst), "pot_AB": sum(r["pot"] for r in lst if r["tier"] in ("A", "B")),
                   "pot": sum(r["pot"] for r in lst), "seat": seat.get(p),
                   "actions": {a: sum(1 for r in lst if r["tier"] in ("A", "B") and r["action"] == a) for a in ACTIONS},
                   "top": [r["id"] for r in lst[:10]]}
    out = {"rows": rows, "summary": summ, "seat": seat, "actions": ACTIONS, "no_vox23": sorted(NOVOX23), "no_matrix": sorted(NO_MATRIX), "review": sum(1 for r in rows if r["review"]),
           "totals": {"pot": sum(r["pot"] for r in rows), "pot_A": sum(r["pot"] for r in rows if r["tier"] == "A"),
                      "pot_AB": sum(r["pot"] for r in rows if r["tier"] in ("A", "B")),
                      "census_A": sum(r["census"] for r in rows if r["tier"] == "A"), "census_AB": sum(r["census"] for r in rows if r["tier"] in ("A", "B")),
                      "rec": sum(r["rec"] for r in rows), "gap": sum(r["gap"] for r in rows), "aff": sum(r["aff"] for r in rows), "trans": sum(r["trans"] for r in rows),
                      "actions_AB": {a: sum(1 for r in rows if r["tier"] in ("A", "B") and r["action"] == a) for a in ACTIONS},
                      "typ_AB": {}, "dec_AB": {}}}
    for r in rows:
        if r["tier"] in ("A", "B"):
            out["totals"]["typ_AB"][r["typ"] or "—"] = out["totals"]["typ_AB"].get(r["typ"] or "—", 0) + 1
    json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    write_xlsx(out, xlsx)
    T = out["totals"]
    print(f"secciones {len(rows)} · potencial {T['pot']:,.0f} · A {T['pot_A']:,.0f} ({T['census_A']:,} electores) · A+B {T['pot_AB']:,.0f}")
    print("acciones A+B", T["actions_AB"])
    print("escaños", seat)
    for r in rows[:12]:
        print(r["rank"], r["pname"], r["muni"], r["barrio"], r["sec"], round(r["pot"]), round(r["score"]), r["action"], "PP", round(r["pp"], 1), "pred", round(r["pred"] or 0, 1))


def write_xlsx(out, path):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    TYPL = {"rural_env": "Rural envejecido", "rural": "Rural y pueblos", "muy_acomodado": "Urbano muy acomodado", "acomodado": "Urbano acomodado", "medio_alto": "Urbano medio-alto",
            "joven": "Barrio joven y familiar", "medio": "Urbano medio", "inmigracion": "Barrio de inmigración", "popular": "Periferia popular"}
    wb = Workbook()
    ws = wb.active
    ws.title = "Ranking de secciones"
    ws["A1"] = "Secciones prioritarias para el trabajo de campo del PP · Generales 29N 2026"
    ws["A1"].font = Font(bold=True, size=14, color="0E2A47")
    ws["A2"] = ("Votos potenciales = 50 % del voto PP 2023 perdido (a VOX, SALF o abstención, estimado) + 50 % de la brecha con el perfil (20 % si es estructural) + 50 % del votante transversal del PSOE + 3 % de la abstención afín. "
                "Puntuación = votos potenciales × 1,3 si el PP disputa el último escaño de la provincia × 1,2 si es sección bisagra.")
    ws["A2"].font = Font(italic=True, size=9, color="555555")
    H = ["Prioridad", "Rango España", "Rango provincia", "Provincia", "Comunidad", "Municipio", "Barrio", "Sección", "Código INE", "Censo", "Participación %",
         "PP %", "PP esperado por perfil %", "Δ PP vs 2023", "1.ª fuerza", "PP posición", "Distancia al 1.º (pts)", "Ventaja PP (pts)",
         "Renta/persona", "Edad media", "Tipo de barrio", "Recuperables VOX/SALF", "Recuperables abstención", "Brecha de perfil", "Votante transversal PSOE", "Abstención afín",
         "Votos potenciales", "Puntuación", "Acción recomendada", "Escaño en juego"]
    for j, h in enumerate(H, 1):
        c = ws.cell(4, j, h); c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="0E2A47")
        c.alignment = Alignment(wrap_text=True, vertical="center")
    fills = {"A": "1F6FB2", "B": "8FB8DE", "C": "DCE8F4"}
    for i, r in enumerate(out["rows"], 5):
        vals = [r["tier"], r["rank"], r["rank_prov"], r["pname"], r["ccaa"], r["muni"], r["barrio"], r["sec"], r["id"], r["census"],
                round(r["part"], 2) if r["part"] else None, round(r["pp"], 2), round(r["pred"], 2) if r["pred"] is not None else None,
                round(r["dpp"], 2) if r["dpp"] is not None else None, r["first"], r["pp_rank"], round(r["gap_first"], 2),
                round(r["lead"], 2) if r["lead"] is not None else None, r["renta"], r["edad"], TYPL.get(r["typ"], ""),
                round(r["rec_vox"]), round(r["rec_abst"]), round(r["gap"]), round(r["trans"]), round(r["aff"]), round(r["pot"]), round(r["score"]),
                out["actions"][r["action"]], "Sí" if r["seat"] else ""]
        for j, v in enumerate(vals, 1):
            c = ws.cell(i, j, v)
            if j == 1 and r["tier"]:
                c.fill = PatternFill("solid", fgColor=fills[r["tier"]])
                if r["tier"] == "A":
                    c.font = Font(bold=True, color="FFFFFF")
    for j, w in enumerate([8, 8, 8, 16, 18, 22, 22, 9, 12, 8, 9, 7, 9, 8, 10, 7, 9, 8, 9, 7, 20, 10, 10, 9, 10, 9, 9, 9, 40, 8], 1):
        ws.column_dimensions[get_column_letter(j)].width = w
    ws.freeze_panes = "G5"
    ws.auto_filter.ref = f"A4:{get_column_letter(len(H))}{4 + len(out['rows'])}"
    s2 = wb.create_sheet("Resumen por provincia")
    s2.append(["Provincia", "Secciones A", "Secciones B", "Secciones C", "Votos potenciales (A+B)", "Votos potenciales (todas)", "Último escaño en juego"] + list(out["actions"].values()))
    for c in s2[1]:
        c.font = Font(bold=True, color="FFFFFF"); c.fill = PatternFill("solid", fgColor="0E2A47"); c.alignment = Alignment(wrap_text=True)
    for p, x in sorted(out["summary"].items(), key=lambda kv: -kv[1]["pot_AB"]):
        st = x["seat"]
        s2.append([x["name"], x["A"], x["B"], x["C"], round(x["pot_AB"]), round(x["pot"]),
                   f"{st['ultima']} frente a {st['proxima']} por {st['margin']} votos" if st else ""] + [x["actions"][a] for a in out["actions"]])
    for j, w in enumerate([22, 10, 10, 10, 14, 14, 30, 16, 16, 16, 16, 16], 1):
        s2.column_dimensions[get_column_letter(j)].width = w
    s3 = wb.create_sheet("Metodología")
    for line in __doc__.strip().splitlines():
        s3.append([line])
    s3.column_dimensions["A"].width = 120
    wb.save(path)


if __name__ == "__main__":
    main(*sys.argv[1:8])
