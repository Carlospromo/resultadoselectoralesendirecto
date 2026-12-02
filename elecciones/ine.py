"""Indicadores del INE por sección censal y municipio (ficheros estáticos).

Los ficheros elecciones/data/ine/{prov}.json se generan con
tools/build_ine_data.py a partir de la API JSON pública del INE (la misma que
usa el servidor MCP oficial del INE). Aquí solo se leen: la web no llama al INE
en tiempo real.
"""

import functools
import json
import os

_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "ine")

LABELS = {
    "renta_persona": "Renta neta media por persona (€)",
    "renta_hogar": "Renta neta media por hogar (€)",
    "renta_mediana_uc": "Mediana de la renta por unidad de consumo (€)",
    "poblacion": "Población",
    "edad_media": "Edad media",
    "pct_menores18": "% menores de 18 años",
    "pct_65mas": "% de 65 y más años",
    "tam_hogar": "Tamaño medio del hogar",
    "pct_unipersonales": "% hogares unipersonales",
    "pct_espanola": "% población española",
}


@functools.lru_cache(maxsize=64)
def _load(prov):
    path = os.path.join(_DIR, f"{prov}.json")
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


def sections(prov):
    data = _load(prov)
    return data["sections"] if data else {}


def municipality(prov, muni_code):
    data = _load(prov)
    return data["municipalities"].get(muni_code) if data else None


def metadata(prov):
    data = _load(prov)
    if not data:
        return None
    return {"year": data["year"], "tables": data["tables"], "source": data["source"], "labels": LABELS}
