"""Censo y votantes RESIDENTES de la convocatoria anterior, por territorio.

Los totales de 2023 que da la API (provincia, comunidad y total estatal)
incluyen a los residentes en el extranjero (CERA); los datos de 2026 durante
la jornada solo incluyen las mesas, es decir, a los residentes en España. Para
comparar lo mismo con lo mismo se suman los municipios de 2023, que no llevan
CERA.

Entrada: carpeta con los 52 ficheros `getEscrutinioMunicipios/ANT/2/{prov}/07-23`
guardados como `m23_{prov}.csv`.

    python tools/build_prev_residentes.py carpeta elecciones/data/residentes_prev.json
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from elecciones.api_client import parse_escrutinio_municipios  # noqa: E402


def main(src, dst):
    provinces, communities, national = {}, {}, [0, 0]
    for n in range(1, 53):
        prov = f"{n:02d}"
        with open(os.path.join(src, f"m23_{prov}.csv"), encoding="utf-8", newline="") as fh:
            recs = [r for r in parse_escrutinio_municipios(fh.read()) if r["district"] == "99"]
        census = sum(r["census"] for r in recs)
        voters = sum(r["total_voters"] for r in recs)
        provinces[prov] = [census, voters]
        com = communities.setdefault(recs[0]["ccaa"], [0, 0])
        com[0] += census
        com[1] += voters
        national[0] += census
        national[1] += voters
    out = {
        "_comment": "Convocatoria anterior, solo residentes en España (suma de municipios): [censo, votantes].",
        "national": national,
        "communities": dict(sorted(communities.items())),
        "provinces": provinces,
    }
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=1)
    print("nacional:", national, f"participación {national[1] / national[0]:.2%}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
