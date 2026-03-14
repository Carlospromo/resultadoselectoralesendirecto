"""Client for the Junta de Castilla y León electoral data API.

Fetches and parses CSV data from the official press portal.
All endpoints return CSV with semicolon separators.
"""

import csv
import io
import logging
import httpx

import config

logger = logging.getLogger(__name__)

_auth = (config.ELECTORAL_API_USER, config.ELECTORAL_API_PASSWORD)
_base = config.ELECTORAL_BASE_URL
_code = config.ELECTION_CODE
_prev = config.PREV_ELECTION_REF


def _get(path):
    """Make authenticated GET request to the electoral API."""
    url = f"{_base}{path}"
    try:
        resp = httpx.get(url, auth=_auth, timeout=15.0)
        resp.raise_for_status()
        return resp.text
    except Exception as e:
        logger.warning("API request failed [%s]: %s", path, e)
        return None


def _parse_csv(raw):
    """Parse semicolon-separated CSV into list of dicts."""
    if not raw:
        return []
    reader = csv.DictReader(io.StringIO(raw), delimiter=";")
    return list(reader)


# ── Public API ──────────────────────────────────────────────


def get_envio():
    """Get current dispatch (envío) number. Returns int or None."""
    raw = _get(f"/descargas/csv/data/getEnvio/{_code}")
    if raw is None:
        return None
    try:
        return int(raw.strip())
    except (ValueError, AttributeError):
        logger.warning("Could not parse envio: %r", raw[:200])
        return None


def get_escrutinio_totales(envio):
    """Get scrutiny totals by community and province.

    Returns the raw parsed CSV rows (list of dicts).
    """
    raw = _get(f"/descargas/csv/data/getEscrutinioTotales/{_code}/{envio}")
    if raw is None:
        return None
    rows = _parse_csv(raw)
    if not rows:
        logger.warning("Empty escrutinio totales for envio %s. Raw[:300]: %r", envio, raw[:300])
    return rows


def get_escrutinio_municipios(prov_code, envio):
    """Get scrutiny results per municipality for a province.

    Returns the raw parsed CSV rows (list of dicts).
    """
    raw = _get(
        f"/descargas/csv/data/getEscrutinioMunicipios/{_code}/{prov_code}/{envio}"
    )
    if raw is None:
        return None
    return _parse_csv(raw)


def get_avances_totales(envio):
    """Get participation advance data.

    Returns the raw parsed CSV rows (list of dicts).
    """
    raw = _get(f"/descargas/csv/data/getAvancesTotales/{_code}/{envio}")
    if raw is None:
        return None
    return _parse_csv(raw)


def get_historico_2022():
    """Get 2022 election results (totals by province) for comparison.

    Returns the raw parsed CSV rows (list of dicts).
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioTotales/ANT/{_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_csv(raw)


def get_historico_municipios_2022(prov_code):
    """Get 2022 election results per municipality for a province.

    Returns the raw parsed CSV rows (list of dicts).
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioMunicipios/ANT/{_code}/{prov_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_csv(raw)


def get_candidaturas_2022():
    """Get 2022 party/candidacy list.

    Returns the raw parsed CSV rows (list of dicts).
    """
    raw = _get(
        f"/descargas/csv/fijos/getCandidaturas/ANT/{_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_csv(raw)


def fetch_all():
    """Fetch all available data from the API.

    Returns a dict with all data, or None if the API is unreachable.
    """
    envio = get_envio()
    if envio is None:
        return None

    escrutinio = get_escrutinio_totales(envio)
    historico = get_historico_2022()
    candidaturas_2022 = get_candidaturas_2022()

    # Fetch municipality data for all provinces (2026 and 2022)
    municipios = {}
    municipios_2022 = {}
    for prov_code in config.PROVINCES:
        muni_data = get_escrutinio_municipios(prov_code, envio)
        if muni_data is not None:
            municipios[prov_code] = muni_data

        muni_hist = get_historico_municipios_2022(prov_code)
        if muni_hist is not None:
            municipios_2022[prov_code] = muni_hist

    avances = get_avances_totales(envio)

    return {
        "envio": envio,
        "escrutinio": escrutinio,
        "historico": historico,
        "candidaturas_2022": candidaturas_2022,
        "municipios": municipios,
        "municipios_2022": municipios_2022,
        "avances": avances,
    }
