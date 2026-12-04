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
_BARRIOS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "barrios")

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


@functools.lru_cache(maxsize=64)
def barrios(muni_code):
    """Distrito y barrio (OpenStreetMap) de cada sección de una capital de provincia.

    Generado con tools/build_barrios.py. {} si el municipio no es capital.
    """
    try:
        with open(os.path.join(_BARRIOS_DIR, f"{muni_code}.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


_PREV_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "mesas2023")
STABLE_RATIO = (0.85, 1.20)   # censo 2026 / censo 2023 para considerar la sección comparable


@functools.lru_cache(maxsize=64)
def mesas_2023(prov):
    """Resultados de julio de 2023 por sección y mesa (tools/import_mesas_2023.py)."""
    try:
        with open(os.path.join(_PREV_DIR, f"{prov}.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {"sections": {}, "mesas": {}}


@functools.lru_cache(maxsize=64)
def sections_ine(prov, year):
    """Indicadores del INE de un año concreto (elecciones/data/ine/{año}/{prov}.json)."""
    path = os.path.join(_DIR, str(year), f"{prov}.json")
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)["sections"]
    except (OSError, ValueError, KeyError):
        return {}


def comparable(census_now, census_prev):
    """True si la sección mantiene código y su censo no cambia de forma sospechosa."""
    if not census_now or not census_prev:
        return False
    r = census_now / census_prev
    return STABLE_RATIO[0] <= r <= STABLE_RATIO[1]
