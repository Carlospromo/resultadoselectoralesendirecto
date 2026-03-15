"""Client for the Junta de Castilla y León electoral data API.

Both /data/ (live 2026) and /fijos/ (historical 2022) endpoints return
semicolon-separated lines with zero-padded values and NO header row.
Percentages use implicit 2-decimal encoding (e.g. "06500" = 65.00%).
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

_client = httpx.Client(
    auth=_auth,
    timeout=httpx.Timeout(connect=10.0, read=20.0, write=10.0, pool=10.0),
    limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
)


def _get(path, retries=2):
    """Make authenticated GET request to the electoral API with retry on timeout."""
    url = f"{_base}{path}"
    for attempt in range(1 + retries):
        try:
            resp = _client.get(url)
            resp.raise_for_status()
            return resp.text
        except (httpx.TimeoutException, httpx.ConnectError) as e:
            if attempt < retries:
                logger.info("Retry %d/%d for [%s]: %s", attempt + 1, retries, path, e)
                continue
            logger.warning("API request failed after %d attempts [%s]: %s", retries + 1, path, e)
            return None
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


def _parse_escrutinio_totales(raw):
    """Parse getEscrutinioTotales format (both /data/ and /fijos/).

    Semicolon-separated, no headers. Used for both 2026 live and 2022 historical.

    The type identifier in field[1] distinguishes record types:
      "CM" = Community aggregate (first record)
      "PR" = Province-level data

    Header fields (by semicolon index):
      0: Timestamp            (YYMMddHHmm, 10 chars)
      1: Type identifier      "CM" or "PR"
      2: Código de comunidad  e.g. "08" (CyL)
      3: Código de provincia  e.g. "47" (Valladolid), "99" for CM
      4: Valor fijo "9"
      5: Nombre               (padded to 50 chars)
      6: Número de mesas totales
      7: Censo de mesas totales
      8: Censo escrutado
      9: Porcentaje censo escrutado  (implicit 2 decimals)
     10: Total votantes
     11: Porcentaje votantes
     12: Abstención
     13: Porcentaje abstención
     14: Votos en blanco
     15: Porcentaje blancos
     16: Votos nulos
     17: Porcentaje nulos
     18: Diputados a elegir
     19: Código última candidatura
     20: Código candidatura más próxima
     21: Número de votos faltantes

    Then repeating candidatura blocks of 5 fields each:
     22+5i: Código candidatura
     23+5i: Siglas (padded 55 chars)
     24+5i: Votos
     25+5i: Porcentaje votos
     26+5i: Diputados electos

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

        record_type = fields[1].strip()  # "CM" or "PR"
        cod_provincia = fields[3].strip()  # province code (field 3, NOT 2)
        nombre = fields[5].strip()
        censo_total = fields[7].strip()
        pct_escrutado = fields[9].strip()
        votantes = fields[10].strip()
        blancos = fields[14].strip()
        nulos = fields[16].strip()
        diputados = fields[18].strip() if len(fields) > 18 else "0"
        cod_ultima = fields[19].strip() if len(fields) > 19 else ""
        cod_proxima = fields[20].strip() if len(fields) > 20 else ""
        votos_faltantes = fields[21].strip() if len(fields) > 21 else "0"

        pct_escrutado_dec = _fwpct(pct_escrutado)

        # Parse candidatura blocks starting at field 22, 5 fields per party
        remaining = fields[22:]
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
                "CODIGO_MUNICIPIO": "000",
                "NOMBRE_MUNICIPIO": nombre,
                "CENSO": censo_total,
                "PORCENTAJE_ESCRUTADO": pct_escrutado_dec,
                "VOTANTES": votantes,
                "VOTOS_BLANCOS": blancos,
                "VOTOS_NULOS": nulos,
                "DIPUTADOS": diputados,
                "COD_ULTIMA_CANDIDATURA": cod_ultima,
                "COD_PROXIMA_CANDIDATURA": cod_proxima,
                "VOTOS_FALTANTES": votos_faltantes,
                "CODIGO_CANDIDATURA": cod_cand,
                "SIGLAS": siglas,
                "VOTOS": votos,
                "PORCENTAJE": _fwpct(pct_votos),
                "ESCANOS": escanos,
                "_RECORD_TYPE": record_type,  # "CM" or "PR"
            })

    if rows:
        logger.info(
            "Parsed %d totales rows (types: %s, provinces: %s, sample: %s)",
            len(rows),
            sorted(set(r["_RECORD_TYPE"] for r in rows)),
            sorted(set(r["CODIGO_PROVINCIA"] for r in rows)),
            [(r["SIGLAS"], r["VOTOS"], r["PORCENTAJE"]) for r in rows[:3]],
        )
    else:
        logger.warning("Parsed 0 totales rows. Raw[:300]: %r", (raw or "")[:300])
    return rows


def _parse_escrutinio_municipios(raw):
    """Parse getEscrutinioMunicipios CSV (semicolon-separated, no headers).

    Field layout (;-separated):
      [0]  Fecha/hora totalización (10)
      [1]  Código comunidad (2)
      [2]  Código provincia (2)
      [3]  Valor fijo "9" (1)
      [4]  Código municipio (3)
      [5]  Valor fijo "99" (2)
      [6]  Nombre municipio (50)
      [7]  Valor fijo "99" (2)
      [8]  Valor fijo "99" (2)
      [9]  Número de mesas totales (5)
      [10] Censo de mesas totales (8)
      [11] Censo escrutado (8)
      [12] Porcentaje de censo escrutado (5)
      [13] Total votantes (8)
      [14] Porcentaje total de votantes (5)
      [15] Abstención (8)
      [16] Porcentaje de abstención (5)
      [17] Votos en blanco (8)
      [18] Porcentaje de votos en blanco (5)
      [19] Votos nulos (8)
      [20] Porcentaje de votos nulos (5)
      [21..] 50 bloques de 4 campos por candidatura:
             Código candidatura (4), Siglas (55), Votos (8), % votos (5)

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
        if len(fields) < 21:
            logger.debug("Skipping short muni line (%d fields): %s", len(fields), line[:80])
            continue

        cod_provincia = fields[2].strip()
        cod_municipio = fields[4].strip()
        nombre = fields[6].strip()
        censo_total = fields[10].strip()
        pct_escrutado = fields[12].strip()
        votantes = fields[13].strip()
        blancos = fields[17].strip()
        nulos = fields[19].strip()

        pct_escrutado_dec = _fwpct(pct_escrutado)

        # Party blocks start at index 21, each block is 4 fields
        remaining = fields[21:]
        i = 0
        while i + 3 < len(remaining):
            cod_cand = remaining[i].strip()
            siglas = remaining[i + 1].strip()
            votos = remaining[i + 2].strip()
            pct_votos = remaining[i + 3].strip()
            i += 4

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
            })

    if rows:
        logger.info(
            "Parsed %d municipality rows (provinces: %s, munis: %d)",
            len(rows),
            sorted(set(r["CODIGO_PROVINCIA"] for r in rows)),
            len(set(r["CODIGO_MUNICIPIO"] for r in rows)),
        )
    else:
        logger.warning("Parsed 0 municipality rows. Raw[:300]: %r", (raw or "")[:300])
    return rows


def _parse_fijos_candidaturas(raw):
    """Parse /fijos/ candidaturas format (semicolon-separated, no headers).

    Field layout:
      [0] Código de la candidatura (4)
      [1] Código de agrupación de la candidatura (4)
      [2] Siglas de la candidatura (55)
      [3] Denominación de la candidatura (200)
    """
    if not raw:
        return []

    rows = []
    for line in raw.strip().split("\n"):
        line = line.rstrip("\r")
        if not line:
            continue
        fields = line.split(";")
        if len(fields) < 3:
            continue
        cod = fields[0].strip()
        siglas = fields[2].strip()
        nombre = fields[3].strip() if len(fields) > 3 else ""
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

    Returns parsed rows (list of dicts) from semicolon-separated format.
    """
    raw = _get(f"/descargas/csv/data/getEscrutinioTotales/{_code}/{envio}")
    if raw is None:
        return None
    rows = _parse_escrutinio_totales(raw)
    if not rows:
        logger.warning("Empty escrutinio totales for envio %s. Raw[:300]: %r", envio, raw[:300])
    return rows


def get_escrutinio_municipios(prov_code, envio):
    """Get scrutiny results per municipality for a province.

    Returns parsed rows (list of dicts) from semicolon-separated format.
    """
    raw = _get(
        f"/descargas/csv/data/getEscrutinioMunicipios/{_code}/{prov_code}/{envio}"
    )
    if raw is None:
        return None
    return _parse_escrutinio_municipios(raw)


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

    Same semicolon format as 2026, from /fijos/ endpoints.
    Returns the parsed rows (list of dicts) compatible with data_transform.
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioTotales/ANT/{_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_escrutinio_totales(raw)


def get_historico_municipios_2022(prov_code):
    """Get 2022 election results per municipality for a province.

    Same semicolon format as 2026, from /fijos/ endpoints.
    Returns the parsed rows (list of dicts) compatible with data_transform.
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioMunicipios/ANT/{_code}/{prov_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_escrutinio_municipios(raw)


def get_candidaturas():
    """Get 2026 live party/candidacy list.

    Returns list of dicts with cod_candidatura, siglas, nombre.
    """
    raw = _get(f"/descargas/csv/fijos/getCandidaturas/{_code}")
    if raw is None:
        return None
    return _parse_fijos_candidaturas(raw)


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
