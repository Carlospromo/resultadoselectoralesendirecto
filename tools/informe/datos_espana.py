"""Datos para el informe nacional, comunidad a comunidad.

    ELECTORAL_API_USER=… ELECTORAL_API_PASSWORD=… python tools/informe/datos_espana.py espana.json

Descarga de la API, para las 52 provincias, los municipios de 2026 (recuento provisional) y de
2023, y los totales oficiales (estatal, comunidades y provincias) de ambos años con los escaños.
Las candidaturas se agrupan por familia para poder comparar entre convocatorias.
~110 peticiones: muy por debajo del límite de la API.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from elecciones import api_client as api  # noqa: E402
from elecciones.parties import Catalog  # noqa: E402

SMALL = {"de", "del", "la", "las", "el", "los", "y", "i", "e", "da", "do", "das", "dos", "d", "en", "a"}


def nice(name):
    """«ROZAS DE MADRID (LAS)» → «Las Rozas de Madrid»; respeta «/» y apóstrofos."""
    name = name.strip()
    m = re.match(r"^(.*)\s+\(([^)]+)\)$", name)
    if m:
        art = m.group(2)
        name = art + (m.group(1) if art.endswith("'") else " " + m.group(1))
    out = []
    for i, w in enumerate(re.split(r"(\s+|/|-)", name.lower())):
        if not w.strip() or w in "/-":
            out.append(w)
            continue
        parts = w.split("'")
        parts = [p if (j == 0 and len(parts) > 1 and p in ("l", "d", "s", "n")) else
                 (p if (p in SMALL and i > 0) else p[:1].upper() + p[1:]) for j, p in enumerate(parts)]
        word = "'".join(parts)
        if len(parts) > 1 and parts[0] in ("l", "d", "s", "n"):
            word = (parts[0].upper() if i == 0 else parts[0]) + "'" + parts[1][:1].upper() + parts[1][1:]
        out.append(word)
    return "".join(out)


def agg(records, catalog):
    out = {}
    for r in records:
        if r["district"] != "99":
            continue
        parties = {}
        for p in r["parties"]:
            info = catalog.resolve(p["code"], p["siglas"])
            e = parties.setdefault(info["key"], {"s": p["siglas"], "c": info["color"], "v": 0})
            e["v"] += p["votes"]
        out[r["prov"] + r["muni"]] = {"n": nice(r["name"]), "cen": r["census"], "vot": r["total_voters"],
                                      "nul": r["nulos"], "p": parties}
    return out


def totals(records, catalog):
    out = {}
    for r in records:
        votes, seats = {}, {}
        for p in r["parties"]:
            info = catalog.resolve(p["code"], p["siglas"])
            k = info["key"]
            e = votes.setdefault(k, {"s": p["siglas"], "c": info["color"], "v": 0})
            e["v"] += p["votes"]
            if p["seats"]:
                seats[k] = seats.get(k, 0) + p["seats"]
        key = {"TO": "ES", "CM": "CM" + r["ccaa"], "PR": "PR" + r["prov"]}[r["type"]]
        out[key] = {"n": r["name"], "ccaa": r["ccaa"], "prov": r["prov"], "cen": r["census"], "vot": r["total_voters"],
                    "nul": r["nulos"], "esc": r["seats"], "p": votes, "seats": seats,
                    "part": r["participation_pct"], "scr": r["scrutiny_pct"], "ts": r["timestamp"]}
    return out


def main(dst):
    envio = api.get_envio()
    cat, pcat = Catalog(api.get_candidaturas()), Catalog(api.get_prev_candidaturas())
    t26 = totals(api.get_escrutinio_totales(envio), cat)
    t23 = totals(api.get_prev_escrutinio_totales(), pcat)
    munis = {}
    for n in range(1, 53):
        prov = f"{n:02d}"
        cur = agg(api.get_escrutinio_municipios(prov, envio), cat)
        prev = agg(api.get_prev_escrutinio_municipios(prov), pcat)
        for code, m in cur.items():
            munis[code] = {"cur": m, "prev": prev.get(code)}
        print(prov, len(cur), end=" ", flush=True)
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump({"envio": envio, "t26": t26, "t23": t23, "munis": munis}, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"\nenvío {envio}: {len(munis)} municipios → {dst}")


if __name__ == "__main__":
    main(sys.argv[1])
