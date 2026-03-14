"""Cache layer for 2022 historical election data.

Reads from SQLite (populated by `python manage.py cache_2022`).
Falls back to live API if cache is empty.
"""

import logging

import config
from elecciones import api_client, data_transform
from elecciones.models import CachedAPIResponse

logger = logging.getLogger(__name__)


def get_2022_totals():
    """Get 2022 community + province totals.

    Returns the same structure as data_transform.transform_escrutinio():
    {"community": {...}, "provinces": {...}} or None.
    """
    try:
        cached = CachedAPIResponse.objects.filter(key="historico_totales_2022").first()
        if cached:
            return cached.data
    except Exception:
        logger.debug("Cache table not ready, trying live API")

    # Fallback to live API
    rows = api_client.get_historico_2022()
    if rows:
        result = data_transform.transform_escrutinio(rows, is_2022=True)
        # Cache for next time
        if result:
            try:
                CachedAPIResponse.objects.update_or_create(
                    key="historico_totales_2022",
                    defaults={"data": result},
                )
            except Exception:
                pass
        return result
    return None


def get_2022_municipalities(prov_code):
    """Get 2022 municipality data for a province.

    Returns list of municipality dicts or [].
    """
    cache_key = f"historico_municipios_2022_{prov_code}"

    try:
        cached = CachedAPIResponse.objects.filter(key=cache_key).first()
        if cached:
            return cached.data
    except Exception:
        logger.debug("Cache table not ready, trying live API")

    # Fallback to live API
    rows = api_client.get_historico_municipios_2022(prov_code)
    if rows:
        munis = data_transform.transform_municipios(rows, prov_code)
        # Cache for next time
        if munis:
            try:
                CachedAPIResponse.objects.update_or_create(
                    key=cache_key,
                    defaults={"data": munis},
                )
            except Exception:
                pass
        return munis
    return []


def get_all_2022_municipalities():
    """Get 2022 municipality data for all CyL provinces.

    Returns dict {prov_code: [municipalities]} .
    """
    result = {}
    for prov_code in config.PROVINCES:
        munis = get_2022_municipalities(prov_code)
        if munis:
            result[prov_code] = munis
    return result
