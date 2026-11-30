"""Datos para el informe de una comunidad (o provincia) municipio a municipio.

    ELECTORAL_API_USER=… ELECTORAL_API_PASSWORD=… \\
        python tools/informe/datos_comunidad.py 28 padron_2881.csv comunidad.json

- Resultados 2026 (recuento provisional) y 2023 de todos los municipios y distritos de la
  provincia, desde la API, con las candidaturas agrupadas por familia.
- Totales provinciales oficiales de ambos años (los de 2023 incluyen el voto CERA).
- Población del padrón del INE (CSV de la tabla 2881 o equivalente: «28001 Nombre;Total;2025;70»)
  para el tamaño de las corporaciones municipales.
- Extrapolación de las generales a concejales: D'Hondt con barrera del 5 % del voto válido.
"""

import csv
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from elecciones import api_client as api  # noqa: E402
from elecciones.parties import Catalog  # noqa: E402

KEEP = ("name", "census", "total_voters", "participation_pct", "blancos", "nulos", "scrutiny_pct", "timestamp")


def concejales(pob):
    """Tamaño de la corporación según el art. 179 de la LOREG."""
    for lim, n in ((100, 3), (250, 5), (1000, 7), (2000, 9), (5000, 11), (10000, 13),
                   (20000, 17), (50000, 21), (100000, 25)):
        if pob <= lim:
            return n
    n = 25 + -(-(pob - 100000) // 100000)
    return n + 1 if n % 2 == 0 else n


def dhondt(votes, valid, seats, barrier=0.05):
    elig = {k: v for k, v in votes.items() if v >= barrier * valid}
    out = {k: 0 for k in elig}
    for _ in range(seats):
        k = max(elig, key=lambda x: (elig[x] / (out[x] + 1), elig[x]))
        out[k] += 1
    return {k: v for k, v in out.items() if v}


def agg(records, catalog):
    out = {}
    for r in records:
        parties = {}
        for p in r["parties"]:
            info = catalog.resolve(p["code"], p["siglas"])
            e = parties.setdefault(info["key"], {"siglas": p["siglas"], "color": info["color"], "votes": 0, "pct": 0})
            e["votes"] += p["votes"]
            e["pct"] += p["pct"]
        key = r["prov"] + r["muni"] + ("" if r["district"] == "99" else "-" + r["district"])
        out[key] = {**{k: r[k] for k in KEEP}, "parties": parties}
    return out


def padron(path, prov):
    names, pob, year = {}, {}, 0
    with open(path, encoding="utf-8-sig") as fh:
        rows = [r for r in csv.reader(fh, delimiter=";") if r and r[0][:2] == prov and r[0][:5].isdigit()]
    year = max(int(r[2]) for r in rows if r[1] == "Total")
    for r in rows:
        name = r[0][6:]
        if ", " in name:
            a, b = name.rsplit(", ", 1)
            name = b + a if b.endswith("'") else f"{b} {a}"
        names[r[0][:5]] = name
        if r[1] == "Total" and int(r[2]) == year:
            pob[r[0][:5]] = int(r[3].replace(".", ""))
    return names, pob, year


def totals(rec, catalog):
    votes, seats = {}, {}
    for p in rec["parties"]:
        k = catalog.resolve(p["code"], p["siglas"])["key"]
        votes[k] = votes.get(k, 0) + p["votes"]
        seats[k] = seats.get(k, 0) + p["seats"]
    return {**{k: rec[k] for k in ("census", "total_voters", "participation_pct", "blancos", "nulos", "seats", "name")},
            "votes": votes, "party_seats": {k: v for k, v in seats.items() if v}}


def main(prov, padron_csv, dst):
    envio = api.get_envio()
    cat, pcat = Catalog(api.get_candidaturas()), Catalog(api.get_prev_candidaturas())
    cur = agg(api.get_escrutinio_municipios(prov, envio), cat)
    prev = agg(api.get_prev_escrutinio_municipios(prov), pcat)
    names, pob, year = padron(padron_csv, prov)
    tot = next(r for r in api.get_escrutinio_totales(envio) if r["type"] == "PR" and r["prov"] == prov)
    tot23 = next(r for r in api.get_prev_escrutinio_totales() if r["type"] == "PR" and r["prov"] == prov)
    munis = {}
    for code, c in cur.items():
        if "-" in code:
            continue
        valid = c["total_voters"] - c["nulos"]
        seats = concejales(pob.get(code, 0))
        munis[code] = {"name": names.get(code, c["name"]), "pob": pob.get(code), "concejales": seats,
                       "cur": c, "prev": prev.get(code),
                       "municipales": dhondt({k: v["votes"] for k, v in c["parties"].items()}, valid, seats)}
    out = {"envio": envio, "prov": prov, "padron": year, "munis": munis,
           "districts": {k: {"cur": v, "prev": prev.get(k)} for k, v in cur.items() if "-" in k},
           "total26": totals(tot, cat), "total23": totals(tot23, pcat)}
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False)
    print(f"envío {envio}: {len(munis)} municipios, {len(out['districts'])} distritos → {dst}")


if __name__ == "__main__":
    main(*sys.argv[1:4])
