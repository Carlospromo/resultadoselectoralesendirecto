"""Datos por sección censal para el informe sociodemográfico (uso interno).

Une, para cada sección censal de 2026:
- el recuento provisional de 2026 por mesa (ficheros /mesas/getEscrutinio y /mesas/getAvances
  descargados de la API en una carpeta),
- julio de 2023 por mesa (elecciones/data/mesas2023), solo si la sección es comparable,
- los indicadores del INE de 2024 (elecciones/data/ine) y de 2022 (elecciones/data/ine/2022),
- la población del municipio (padrón 2025), su nombre y si es capital de provincia,
- el distrito y el barrio de OpenStreetMap en las capitales (elecciones/data/barrios).

    python tools/informe/datos_secciones.py carpeta_mesas_2026 espana.json poblacion2025.json secciones.json
"""

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
from elecciones import ine, mesas  # noqa: E402
from elecciones.parties import group_of  # noqa: E402

DATA = os.path.join(ROOT, "elecciones", "data")
IND = ["renta_persona", "renta_hogar", "renta_mediana_uc", "poblacion", "edad_media", "pct_menores18",
       "pct_65mas", "tam_hogar", "pct_unipersonales", "pct_espanola"]


def load(path, default=None):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def main(mesas_dir, espana, poblacion, dst):
    E = load(espana)
    pop = load(poblacion)
    caps = {}
    capsrc = open(os.path.join(ROOT, "tools", "build_barrios.py"), encoding="utf-8").read()
    import ast
    i = capsrc.index("CAPITALS = {")
    caps = ast.literal_eval(capsrc[i + 11:capsrc.index("}", i) + 1])
    ccaa = {t["prov"]: (t["ccaa"], E["t26"]["CM" + t["ccaa"]]["n"]) for k, t in E["t26"].items() if k.startswith("PR")}
    pname = {t["prov"]: t["n"] for k, t in E["t26"].items() if k.startswith("PR")}
    mname = {k[:5]: m["cur"]["n"] for k, m in E["munis"].items()}
    out = []
    stats = {"sections": 0, "census": 0, "cmp": 0, "cmp_census": 0, "prev_only": 0}
    for n in range(1, 53):
        prov = "%02d" % n
        esc = [m for m in mesas.parse_escrutinio(open(os.path.join(mesas_dir, f"getEscrutinio_{prov}.csv"), encoding="utf-8").read())
               if m["census_counted"] >= m["census"]]   # las mesas aún sin escrutar se dejan fuera
        av = mesas.parse_avances(open(os.path.join(mesas_dir, f"getAvances_{prov}.csv"), encoding="utf-8").read())
        secs = {}
        for m in esc:
            cusec = m["prov"] + m["muni"] + m["district"] + m["section"]
            s = secs.setdefault(cusec, {"c": 0, "v": 0, "n": 0, "b": 0, "g": {}, "sig": {}, "a": [[0, 0], [0, 0]], "m": 0})
            s["c"] += m["census"]; s["v"] += m["voters"]; s["n"] += m["null"]; s["b"] += m["blank"]; s["m"] += 1
            for p in m["parties"]:
                g = group_of(p["siglas"])
                s["g"][g] = s["g"].get(g, 0) + p["votes"]
                if p["votes"]:
                    s["sig"][p["siglas"]] = s["sig"].get(p["siglas"], 0) + p["votes"]
            a = av.get((m["muni"], m["district"], m["section"], m["mesa"]))
            if a:
                for j, x in enumerate(a["avances"]):
                    if x:
                        s["a"][j][0] += x["census"] * x["pct"] / 10000
                        s["a"][j][1] += x["census"]
        prev = ine.mesas_2023(prov)["sections"]
        i24 = ine.sections(prov)
        i22 = ine.sections_ine(prov, 2022)
        names = {}
        for code in caps:
            if code[:2] == prov:
                names.update(ine.barrios(code).get("sections", {}))
        for cusec, s in secs.items():
            muni = cusec[:5]
            rec = {
                "id": cusec, "prov": prov, "ccaa": ccaa[prov][0], "muni": muni, "mname": mname.get(muni, muni),
                "pop": pop.get(muni), "cap": muni in caps, "c": s["c"], "v": s["v"], "n": s["n"], "b": s["b"], "g": s["g"], "sig": s["sig"],
                "a": [round(x[0] / x[1] * 100, 2) if x[1] else None for x in s["a"]],
                "i24": {k: (i24.get(cusec) or {}).get(k) for k in IND} if i24.get(cusec) else None,
            }
            if cusec in names:
                rec["dist"], rec["barrio"] = names[cusec]
            p = prev.get(cusec)
            if p and ine.comparable(s["c"], p["c"]):
                rec["p"] = {"c": p["c"], "v": p["v"], "n": p["n"], "b": p["b"], "g": p["g"],
                            "a": [round(x / p["c"] * 100, 2) if p["c"] else None for x in p["a"]]}
                rec["i22"] = {k: (i22.get(cusec) or {}).get(k) for k in IND} if i22.get(cusec) else None
                stats["cmp"] += 1
                stats["cmp_census"] += s["c"]
            elif p:
                stats["prev_only"] += 1
            stats["sections"] += 1
            stats["census"] += s["c"]
            out.append(rec)
        print(prov, pname[prov], len(secs), flush=True)
    meta = {"stats": stats, "provinces": pname, "ccaa": {p: c for p, c in ccaa.items()}, "capitals": caps}
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump({"meta": meta, "sections": out}, fh, ensure_ascii=False, separators=(",", ":"))
    print(stats)


if __name__ == "__main__":
    main(*sys.argv[1:5])
