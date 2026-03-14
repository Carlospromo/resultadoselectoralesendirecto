"""Client for the Junta de Castilla y León electoral data API.

Two formats are used:
- /data/ endpoints (live 2026): semicolon-separated CSV with headers
- /fijos/ endpoints (historical 2022): fixed-width text, no headers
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

# Number of candidatura slots per line in fixed-width format
_MAX_CANDIDATURAS = 50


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


def _parse_fixed_escrutinio(raw):
    """Parse fixed-width escrutinio format (getEscrutinioTotales / getEscrutinioMunicipios).

    Field layout per line (from Junta documentation):
      Timestamp            10
      CodComunidad          2
      CodProvincia          2
      Fijo "9"              1
      CodMunicipio          3
      Fijo "99"             2
      NombreMunicipio      50
      Fijo "99"             2
      Fijo "99"             2
      NumMesas              5
      CensoTotal            8
      CensoEscrutado        8
      PctEscrutado          5  (with implicit 2 decimals, e.g. "06500" = 65.00%)
      Votantes              8
      PctVotantes           5
      Abstencion            8
      PctAbstencion         5
      Blancos               8
      PctBlancos            5
      Nulos                 8
      PctNulos              5
      --- repeated 50 times: ---
      CodCandidatura        4
      SiglasCandidatura    55
      VotosCandidatura      8
      PctVotosCandidatura   5

    Returns list of dicts with named fields matching what data_transform expects.
    """
    if not raw:
        return []

    rows = []
    for line in raw.strip().split("\n"):
        line = line.rstrip("\r")
        if len(line) < 106:
            # Too short to contain the fixed header
            continue

        pos = 0

        def take(n):
            nonlocal pos
            val = line[pos:pos + n]
            pos += n
            return val

        timestamp = take(10)
        cod_comunidad = take(2)
        cod_provincia = take(2)
        take(1)  # fijo "9"
        cod_municipio = take(3)
        take(2)  # fijo "99"
        nombre_municipio = take(50).strip()
        take(2)  # fijo "99"
        take(2)  # fijo "99"
        num_mesas = take(5)
        censo_total = take(8)
        censo_escrutado = take(8)
        pct_escrutado = take(5)
        votantes = take(8)
        pct_votantes = take(5)
        abstencion = take(8)
        pct_abstencion = take(5)
        blancos = take(8)
        pct_blancos = take(5)
        nulos = take(8)
        pct_nulos = take(5)

        # Parse candidaturas
        candidaturas = []
        for _ in range(_MAX_CANDIDATURAS):
            if pos + 72 > len(line):
                break
            cod_cand = take(4).strip()
            siglas = take(55).strip()
            votos = take(8)
            pct_votos = take(5)

            if not cod_cand or cod_cand == "0000":
                continue
            if not siglas:
                continue

            candidaturas.append({
                "cod_candidatura": cod_cand,
                "siglas": siglas,
                "votos": votos.strip(),
                "pct_votos": pct_votos.strip(),
            })

        # Emit one row per candidatura (same structure as the CSV format)
        # Convert fixed-width percentages: "06500" = 65.00% → "65.00"
        def fwpct(v):
            """Convert fixed-width pct (implicit 2 decimals) to decimal string."""
            try:
                return f"{int(v) / 100:.2f}"
            except (ValueError, TypeError):
                return "0.00"

        pct_escrutado_dec = fwpct(pct_escrutado)
        pct_votantes_dec = fwpct(pct_votantes)
        pct_blancos_dec = fwpct(pct_blancos)
        pct_nulos_dec = fwpct(pct_nulos)

        for cand in candidaturas:
            rows.append({
                "CODIGO_PROVINCIA": cod_provincia,
                "CODIGO_MUNICIPIO": cod_municipio,
                "NOMBRE_MUNICIPIO": nombre_municipio,
                "CENSO": censo_total.strip(),
                "PORCENTAJE_ESCRUTADO": pct_escrutado_dec,
                "VOTANTES": votantes.strip(),
                "VOTOS_BLANCOS": blancos.strip(),
                "VOTOS_NULOS": nulos.strip(),
                "CODIGO_CANDIDATURA": cand["cod_candidatura"],
                "SIGLAS": cand["siglas"],
                "VOTOS": cand["votos"],
                "PORCENTAJE": fwpct(cand["pct_votos"]),
                "ESCANOS": "0",  # Historical data has no seat allocation in the file
            })

    if rows:
        logger.info(
            "Parsed %d rows from fixed-width format (sample SIGLAS: %s)",
            len(rows),
            [r["SIGLAS"] for r in rows[:5]],
        )
    return rows


def _parse_fixed_candidaturas(raw):
    """Parse fixed-width candidaturas format (getCandidaturas).

    Simple format: CodCandidatura(4) + Siglas(55) + NombreCompleto(remaining)
    """
    if not raw:
        return []

    rows = []
    for line in raw.strip().split("\n"):
        line = line.rstrip("\r")
        if len(line) < 59:
            continue
        cod = line[0:4].strip()
        siglas = line[4:59].strip()
        nombre = line[59:].strip() if len(line) > 59 else ""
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
    return _parse_fixed_escrutinio(raw)


def get_historico_municipios_2022(prov_code):
    """Get 2022 election results per municipality for a province.

    Uses fixed-width format from /fijos/ endpoints.
    Returns the parsed rows (list of dicts) compatible with data_transform.
    """
    raw = _get(
        f"/descargas/csv/fijos/getEscrutinioMunicipios/ANT/{_code}/{prov_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_fixed_escrutinio(raw)


def get_candidaturas_2022():
    """Get 2022 party/candidacy list.

    Returns the raw parsed rows (list of dicts).
    """
    raw = _get(
        f"/descargas/csv/fijos/getCandidaturas/ANT/{_code}/{_prev}"
    )
    if raw is None:
        return None
    return _parse_fixed_candidaturas(raw)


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
