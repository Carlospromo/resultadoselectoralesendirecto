"""Client for the Junta de Castilla y León electoral data API.

Two formats are used:
- /data/ endpoints (live 2026): semicolon-separated CSV with headers
- /fijos/ endpoints (historical 2022): semicolon-separated, no headers,
  zero-padded values with implicit 2-decimal percentages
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


def _fwpct(v):
    """Convert zero-padded pct with implicit 2 decimals to decimal string.

    E.g. "06500" → "65.00", "10000" → "100.00", "03139" → "31.39"
    """
    try:
        return f"{int(v) / 100:.2f}"
    except (ValueError, TypeError):
        return "0.00"


def _parse_fijos_escrutinio(raw):
    """Parse /fijos/ escrutinio format (semicolon-separated, no headers).

    The /fijos/ endpoints return semicolon-delimited lines with zero-padded
    values and NO header row. Each line has a fixed header section followed
    by repeating 5-field candidatura blocks.

    Header fields (by semicolon index):
      0: Timestamp/code     e.g. "2202000000"
      1: CodComunidad       e.g. "CM"
      2: CodProvincia       e.g. "08", "47", "05"
      3: CodMunicipio_hi    e.g. "99" (first 2 digits)
      4: CodMunicipio_lo    e.g. "9"  (last digit) → combined = "999"
      5: Nombre             e.g. "Castilla y León" (padded to 50 chars)
      6: NumMesas
      7: CensoTotal
      8: CensoEscrutado
      9: PctEscrutado       (implicit 2 decimals: "10000" = 100.00%)
     10: Votantes
     11: PctVotantes
     12: Abstención
     13: PctAbstención
     14: Blancos
     15: PctBlancos
     16: Nulos
     17: PctNulos
     18: TotalEscaños
     19: unknown (padding)
     20: unknown (padding)
     21: unknown (padding)

    Then repeating candidatura blocks of 5 fields each:
     22+5i: CodCandidatura
     23+5i: Siglas (padded)
     24+5i: Votos
     25+5i: PctVotos
     26+5i: Escaños

    Returns list of dicts with keys matching what data_transform expects.
    """
    if not raw:
        return []

    rows = []
    for line in raw.strip().split("\n"):
        line = line.rstrip("\r")
        if not line:
            continue

        fields = line.split(";")
        if len(fields) < 22:
            logger.debug("Skipping short line (%d fields): %s", len(fields), line[:80])
            continue

        cod_provincia = fields[2].strip()

        # Skip community-aggregate lines (prov codes not in CyL provinces).
        # Community totals are computed by summing province data in transform,
        # so including the aggregate would cause double-counting.
        if cod_provincia not in config.PROVINCES:
            logger.debug(
                "Skipping aggregate line (prov=%s, name=%s)",
                cod_provincia, fields[5].strip()[:30],
            )
            continue

        # Municipality code: combine fields 3 and 4 (e.g. "99"+"9"="999" for aggregate)
        cod_municipio = (fields[3].strip() + fields[4].strip())[-3:]
        nombre = fields[5].strip()
        censo_total = fields[7].strip()
        pct_escrutado = fields[9].strip()
        votantes = fields[10].strip()
        blancos = fields[14].strip()
        nulos = fields[16].strip()
        escanos_total = fields[18].strip()

        pct_escrutado_dec = _fwpct(pct_escrutado)

        # Parse candidatura blocks starting at field 22, 5 fields per party
        cand_start = 22
        remaining = fields[cand_start:]
        i = 0
        while i + 4 < len(remaining):
            cod_cand = remaining[i].strip()
            siglas = remaining[i + 1].strip()
            votos = remaining[i + 2].strip()
            pct_votos = remaining[i + 3].strip()
            escanos = remaining[i + 4].strip()
            i += 5

            if not cod_cand or cod_cand == "0000":
                continue
            if not siglas:
                continue

            rows.append({
                "CODIGO_PROVINCIA": cod_provincia,
                "CODIGO_MUNICIPIO": cod_municipio,
                "NOMBRE_MUNICIPIO": nombre,
                "CENSO": censo_total,
                "PORCENTAJE_ESCRUTADO": pct_escrutado_dec,
                "VOTANTES": votantes,
                "VOTOS_BLANCOS": blancos,
                "VOTOS_NULOS": nulos,
                "CODIGO_CANDIDATURA": cod_cand,
                "SIGLAS": siglas,
                "VOTOS": votos,
                "PORCENTAJE": _fwpct(pct_votos),
                "ESCANOS": escanos,
            })

    if rows:
        logger.info(
            "Parsed %d rows from fijos format (provinces: %s, sample: %s)",
            len(rows),
            sorted(set(r["CODIGO_PROVINCIA"] for r in rows)),
            [(r["SIGLAS"], r["VOTOS"], r["PORCENTAJE"]) for r in rows[:3]],
        )
    else:
        logger.warning("Parsed 0 rows from fijos format. Raw[:300]: %r", (raw or "")[:300])
    return rows


def _parse_fijos_candidaturas(raw):
    """Parse /fijos/ candidaturas format (semicolon-separated, no headers).

    Each line: CodCandidatura;Siglas;NombreCompleto
    """
    if not raw:
        return []

    rows = []
    for line in raw.strip().split("\n"):
        line = line.rstrip("\r")
        if not line:
            continue
        fields = line.split(";")
        if len(fields) < 2:
            continue
        cod = fields[0].strip()
        siglas = fields[1].strip() if len(fields) > 1 else ""
        nombre = fields[2].strip() if len(fields) > 2 else ""
        if cod and siglas:
            rows.append({
                "cod_candidatura": cod,
                "siglas": siglas,
                "nombre": nombre,
            })
    return rows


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

    Uses fixed-width format from /fijos/ endpoints.
    Returns the parsed rows (list of dicts) compatible with data_transform.
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioTotales/ANT/{_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_fijos_escrutinio(raw)


def get_historico_municipios_2022(prov_code):
    """Get 2022 election results per municipality for a province.

    Uses /fijos/ endpoints (semicolon-separated, no headers).
    Returns the parsed rows (list of dicts) compatible with data_transform.
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioMunicipios/ANT/{_code}/{prov_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_fijos_escrutinio(raw)


def get_candidaturas_2022():
    """Get 2022 party/candidacy list.

    Returns the raw parsed rows (list of dicts).
    """
    raw = _get(
        f"/descargas/csv/fijos/getCandidaturas/ANT/{_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_fijos_candidaturas(raw)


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
