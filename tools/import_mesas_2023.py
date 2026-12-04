"""Importa los resultados por mesa del Congreso de julio de 2023 (Infoelectoral).

El ZIP oficial (02202307_MESA.zip, área de descargas de infoelectoral.interior.gob.es)
se guarda en elecciones/data/raw/. Este script lo convierte en un JSON por
provincia con cada sección censal y sus mesas, con los votos agrupados en los
grupos comparables de elecciones.parties.GROUPS (PP con UPN, PSOE con sus
federaciones, Sumar con sus confluencias...). No incluye el voto CERA.

    python tools/import_mesas_2023.py elecciones/data/raw/02202307_MESA.zip elecciones/data/mesas2023

Salida {prov}.json:
  {"year": 2023, "sections": {CUSEC: {"c": censo, "v": votantes, "n": nulos, "b": blancos,
     "a": [votantes avance 1, avance 2], "m": nº de mesas, "g": {grupo: votos}}},
   "mesas": {CUSEC: {letra: {...mismos campos salvo "m"...}}}}
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from elecciones import infoelectoral  # noqa: E402
from elecciones.parties import group_of  # noqa: E402


def main(src, dst):
    cands, mesas, votos = infoelectoral.read_zip(src)
    group = {code: group_of(c["siglas"]) for code, c in cands.items()}
    out = {}
    for k, m in mesas.items():
        prov, muni, dist, sec, letter = k
        cusec = prov + muni + dist + sec
        g = {}
        for code, v in votos.get(k, {}).items():
            g[group[code]] = g.get(group[code], 0) + v
        rec = {"c": m["census"], "v": m["voters"], "n": m["null"], "b": m["blank"], "a": m["avances"], "g": g}
        p = out.setdefault(prov, {"year": 2023, "sections": {}, "mesas": {}})
        p["mesas"].setdefault(cusec, {})[letter] = rec
        s = p["sections"].setdefault(cusec, {"c": 0, "v": 0, "n": 0, "b": 0, "a": [0, 0], "m": 0, "g": {}})
        for f in ("c", "v", "n", "b"):
            s[f] += rec[f]
        s["a"] = [s["a"][0] + rec["a"][0], s["a"][1] + rec["a"][1]]
        s["m"] += 1
        for gk, v in g.items():
            s["g"][gk] = s["g"].get(gk, 0) + v
    os.makedirs(dst, exist_ok=True)
    for prov, data in sorted(out.items()):
        with open(os.path.join(dst, f"{prov}.json"), "w", encoding="utf-8") as fh:
            json.dump(data, fh, separators=(",", ":"), sort_keys=True)
    print(f"{len(mesas)} mesas · {sum(len(p['sections']) for p in out.values())} secciones · {len(out)} provincias")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
