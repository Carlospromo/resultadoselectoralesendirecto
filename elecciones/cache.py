"""Cache layer for 2022 historical election data.

Reads from SQLite (populated by `python manage.py cache_2022`).
Falls back to live API if cache is empty.
"""

import logging

import config
from elecciones import api_client, data_transform
from elecciones.models import CachedAPIResponse

logger = logging.getLogger(__name__)

# Bump this version whenever party mappings change to auto-invalidate cache
_CACHE_VERSION = "v3"


def _vkey(key):
    return f"{key}_{_CACHE_VERSION}"


def _invalidate_old(base_key):
    """Delete any cached entries for this base key with old versions."""
    try:
        CachedAPIResponse.objects.filter(key__startswith=base_key).exclude(
            key=_vkey(base_key)
        ).delete()
    except Exception:
        pass


def get_2022_totals():
    """Get 2022 community + province totals.

    Returns the same structure as data_transform.transform_escrutinio():
    {"community": {...}, "provinces": {...}} or None.
    """
    base_key = "historico_totales_2022"
    try:
        cached = CachedAPIResponse.objects.filter(key=_vkey(base_key)).first()
        if cached:
            return cached.data
    except Exception:
        logger.debug("Cache table not ready, trying live API")

    # Invalidate stale cache entries with old versions
    _invalidate_old(base_key)

    # Fallback to live API
    rows = api_client.get_historico_2022()
    if rows:
        result = data_transform.transform_escrutinio(rows, is_2022=True)
        # Cache for next time
        if result:
            try:
                CachedAPIResponse.objects.update_or_create(
                    key=_vkey(base_key),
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
    base_key = f"historico_municipios_2022_{prov_code}"

    try:
        cached = CachedAPIResponse.objects.filter(key=_vkey(base_key)).first()
        if cached:
            return cached.data
    except Exception:
        logger.debug("Cache table not ready, trying live API")

    # Invalidate stale cache entries with old versions
    _invalidate_old(base_key)

    # Fallback to live API
    rows = api_client.get_historico_municipios_2022(prov_code)
    if rows:
        munis = data_transform.transform_municipios(rows, prov_code)
        # Cache for next time
        if munis:
            try:
                CachedAPIResponse.objects.update_or_create(
                    key=_vkey(base_key),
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
