"""Añade el Congreso del 29 de noviembre de 2026 a la serie histórica por sección (elecciones/data/historico).

    python tools/mesas/importar_2026.py TRABAJO/secciones.json

Parte del fichero de trabajo de la cadena del informe (tools/informe/datos_secciones.py, que lee el
escrutinio provisional por mesa de la API), con los votos de cada sección por siglas. Escribe
congreso_202611.json con el mismo formato que importar_historico.py: los votos «p» van por siglas,
no por código del fichero 03, y no hay CERA (el escrutinio provisional no lo incluye). Las mesas sin
escrutar salen de la conciliación del manifiesto público (elecciones/data/analisis/manifest.json).
"""

import collections
import datetime as dt
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
from elecciones.parties import HIST_GROUPS, hist_group_of  # noqa: E402

SALIDA = os.path.join(ROOT, "elecciones", "data", "historico")


def main(src):
    with open(src, encoding="utf-8") as f:
        D = json.load(f)
    with open(os.path.join(ROOT, "elecciones", "data", "analisis", "manifest.json"), encoding="utf-8") as f:
        man = json.load(f)
    sin = collections.Counter(m["prov"] + m["muni"] + m["distrito"] + m["seccion"]
                              for m in man["conciliacion"]["mesas"]["sin_escrutar"])
    grupos = [k for k, _ in HIST_GROUPS]
    filas, siglas = [], collections.Counter()
    for s in sorted(D["sections"], key=lambda s: s["id"]):
        g = collections.Counter()
        for k, v in s["sig"].items():
            g[hist_group_of(k)] += v
            siglas[k] += v
        filas.append([s["id"], s["c"], s["v"], s["n"], s["b"], None, sin.get(s["id"], 0)] + [g[x] for x in grupos]
                     + [dict(sorted(s["sig"].items()))])
        assert s["v"] == s["n"] + s["b"] + sum(s["sig"].values()), s["id"]
    c = sum(r[1] for r in filas)
    v = sum(r[2] for r in filas)
    out = {
        "formato": 1, "eleccion": "congreso", "proceso": "202611", "fecha": "2026-11-29",
        "fuente": "Ministerio del Interior, escrutinio provisional por mesa (API de resultados), envío "
                  + str(man.get("envio")),
        "generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "grupos": [{"id": k, "nombre": l} for k, l in HIST_GROUPS],
        "candidaturas": {k: {"siglas": k, "cabecera": k, "grupo": hist_group_of(k)} for k in sorted(siglas)},
        "columnas": ["id", "c", "v", "n", "b", "m", "x"] + grupos + ["p"], "filas": filas, "cera": {},
        "nacional": {"censo_sin_cera": c, "votantes": v, "participacion_pct": round(v / c * 100, 2),
                     "blancos": sum(r[4] for r in filas), "nulos": sum(r[3] for r in filas),
                     "votos": {k: n for k, n in siglas.most_common(12)},
                     "nota": "Escrutinio provisional sin CERA; los escaños oficiales están en la web en directo."},
    }
    with open(os.path.join(SALIDA, "congreso_202611.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"202611: {len(filas)} secciones · censo {c:,} · votantes {v:,}")


if __name__ == "__main__":
    main(sys.argv[1])
