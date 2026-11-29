"""Avances de participación de la convocatoria anterior (fichero estático).

La API de prensa solo da los avances de 2026. Los de 2023 se cargan de
`elecciones/data/avances_prev.json` (o de la ruta PREV_AVANCES_FILE), con
porcentajes en centésimas y una lista por territorio, [14:00, 18:00]:

    national        -> [4048, 5312]
    communities     -> {"08": [...]}            código de comunidad de la API
    provinces       -> {"28": [...]}
    municipalities  -> {"28079": [...]}         provincia + municipio
    districts       -> {"28079-01": [...]}      municipio + distrito

Los niveles que falten simplemente no se comparan hora a hora.
"""

import functools
import json
import logging
import os
from pathlib import Path

logger = logging.getLogger(__name__)

_DEFAULT = Path(__file__).resolve().parent / "data" / "avances_prev.json"
_LEVELS = ("communities", "provinces", "municipalities", "districts")


@functools.lru_cache(maxsize=1)
def load_historico():
    """Participación de generales anteriores (CER): [14:00, 18:00, final] por elección."""
    path = _DEFAULT.with_name("participacion_historica.json")
    try:
        with open(path, encoding="utf-8") as fh:
            raw = json.load(fh)
    except (OSError, ValueError) as exc:
        logger.warning("Sin serie histórica de participación (%s): %s", path, exc)
        return {}
    return {k: raw.get(k) for k in ("elections", "national", "communities", "source")}


@functools.lru_cache(maxsize=1)
def load_residentes():
    """Censo y votantes de 2023 solo de residentes en España: [censo, votantes]."""
    path = os.getenv("PREV_RESIDENTES_FILE") or _DEFAULT.with_name("residentes_prev.json")
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError) as exc:
        logger.warning("Sin fichero de residentes de la convocatoria anterior (%s): %s", path, exc)
        return {}


@functools.lru_cache(maxsize=1)
def load():
    path = os.getenv("PREV_AVANCES_FILE") or _DEFAULT
    data = {"national": None, **{level: {} for level in _LEVELS}}
    try:
        with open(path, encoding="utf-8") as fh:
            raw = json.load(fh)
    except (OSError, ValueError) as exc:
        logger.warning("Sin fichero de avances anteriores (%s): %s", path, exc)
        return data
    if isinstance(raw.get("national"), list):
        data["national"] = raw["national"]
    for level in _LEVELS:
        if isinstance(raw.get(level), dict):
            data[level] = raw[level]
    return data
