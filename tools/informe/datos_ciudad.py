"""Descarga de la API los resultados por distritos de una ciudad (2026 y 2023).

    ELECTORAL_API_USER=… ELECTORAL_API_PASSWORD=… \\
        python tools/informe/datos_ciudad.py 28 079 madrid.json

Guarda, para el municipio y cada distrito, censo, votantes, nulos, blancos y
los votos y porcentaje de voto válido de TODAS las candidaturas, agrupadas por
familia para poder comparar las dos convocatorias.
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
from elecciones import api_client as api  # noqa: E402
from elecciones.parties import Catalog  # noqa: E402

KEEP = ("name", "census", "censo_escrutado", "scrutiny_pct", "total_voters",
        "participation_pct", "blancos", "nulos", "timestamp")


def pick(records, catalog, muni):
    out = {}
    for rec in records:
        if rec["muni"] != muni:
            continue
        parties = {}
        for p in rec["parties"]:
            info = catalog.resolve(p["code"], p["siglas"])
            e = parties.setdefault(info["key"], {"key": info["key"], "siglas": p["siglas"],
                                                 "color": info["color"], "votes": 0, "pct": 0})
            e["votes"] += p["votes"]
            e["pct"] += p["pct"]
        out[rec["district"]] = {**{k: rec[k] for k in KEEP}, "parties": parties}
    return out


def main(prov, muni, dst):
    envio = api.get_envio()
    data = {
        "envio": envio, "prov": prov, "muni": muni,
        "cur": pick(api.get_escrutinio_municipios(prov, envio), Catalog(api.get_candidaturas()), muni),
        "prev": pick(api.get_prev_escrutinio_municipios(prov), Catalog(api.get_prev_candidaturas()), muni),
    }
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False)
    print(f"envío {envio}: {len(data['cur']) - 1} distritos guardados en {dst}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3])
