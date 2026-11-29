"""Cliente de la API de descargas para medios (Elecciones Generales 29N 2026).

Formato común (manual, apartado 3): texto plano, un registro por línea, campos
separados por «;» SIN cabecera, valores numéricos rellenos con ceros y
porcentajes con dos decimales implícitos («06659» = 66,59 %). Los porcentajes
se devuelven tal cual como enteros en centésimas (6659).

Recomendaciones del manual que se aplican aquí (apartado 4):
  · User-Agent no vacío.
  · Tope propio de peticiones por ventana (el límite es 3.000 / 5 min por IP).
  · Ante 401/403 NO se reintenta: se abre un cortacircuitos temporal.
"""

import collections
import logging
import threading
import time

import httpx

import config

logger = logging.getLogger(__name__)


class ApiError(Exception):
    """Fallo al obtener un fichero de la API."""


class ApiBlocked(ApiError):
    """La API no se consulta: cortacircuitos abierto o tope propio alcanzado."""


_client = httpx.Client(
    auth=(config.ELECTORAL_API_USER, config.ELECTORAL_API_PASSWORD),
    headers={"User-Agent": config.ELECTORAL_USER_AGENT, "Accept": "text/csv, */*"},
    timeout=httpx.Timeout(connect=6.0, read=20.0, write=10.0, pool=10.0),
    limits=httpx.Limits(max_connections=4, max_keepalive_connections=4),
)

_lock = threading.Lock()
_request_times = collections.deque()
_blocked_until = 0.0
_blocked_reason = ""


def status():
    """Estado del cortacircuitos, para exponerlo en /healthz y en el panel."""
    with _lock:
        remaining = max(0, int(_blocked_until - time.monotonic()))
        return {
            "blocked": remaining > 0,
            "blocked_seconds": remaining,
            "blocked_reason": _blocked_reason if remaining > 0 else "",
            "requests_in_window": len(_request_times),
        }


def _block(seconds, reason):
    global _blocked_until, _blocked_reason
    with _lock:
        _blocked_until = time.monotonic() + seconds
        _blocked_reason = reason
    logger.error("API electoral en pausa %ss: %s", seconds, reason)


def _reserve_slot():
    """Comprueba cortacircuitos y tope de peticiones antes de salir a la red."""
    now = time.monotonic()
    with _lock:
        if now < _blocked_until:
            raise ApiBlocked(_blocked_reason)
        while _request_times and now - _request_times[0] > config.RATE_LIMIT_WINDOW:
            _request_times.popleft()
        if len(_request_times) >= config.RATE_LIMIT_MAX:
            raise ApiBlocked("tope propio de peticiones alcanzado")
        _request_times.append(now)


def _get(path):
    """GET autenticado. Devuelve el texto o lanza ApiError."""
    if not config.ELECTORAL_API_USER:
        raise ApiBlocked("faltan ELECTORAL_API_USER / ELECTORAL_API_PASSWORD")
    url = f"{config.ELECTORAL_BASE_URL}{path}"
    last_exc = None
    for attempt in range(2):  # un único reintento, solo ante fallo de red
        _reserve_slot()
        try:
            resp = _client.get(url)
        except httpx.ConnectError as exc:   # único caso que se reintenta (una vez)
            last_exc = exc
            logger.warning("Fallo de conexión [%s] intento %d: %s", path, attempt + 1, exc)
            continue
        except httpx.HTTPError as exc:
            raise ApiError(f"la API no responde ({type(exc).__name__}) en {path}")
        if resp.status_code == 200:
            return resp.content.decode("utf-8", errors="replace")
        if resp.status_code in (401, 403):
            _block(config.AUTH_BACKOFF_SECONDS,
                   f"HTTP {resp.status_code}: revisar credenciales o contactar con soporte")
        elif resp.status_code == 429:
            _block(config.RATE_LIMIT_WINDOW, "HTTP 429: demasiadas peticiones")
        raise ApiError(f"HTTP {resp.status_code} en {path}")
    raise ApiError(f"sin conexión con la API ({type(last_exc).__name__}: {last_exc})")


# ── Parsers ─────────────────────────────────────────────────


def _records(raw, min_fields):
    """Líneas no vacías troceadas por «;» (admite finales CRLF y LF)."""
    for line in (raw or "").splitlines():
        if not line.strip():
            continue
        fields = line.split(";")
        if len(fields) < min_fields:
            logger.debug("Registro corto (%d campos): %.60s", len(fields), line)
            continue
        yield fields


def _i(value):
    try:
        return int(value.strip() or 0)
    except (ValueError, AttributeError):
        return 0


def _parties(fields, start, width):
    """Tabla de candidaturas: bloques de `width` campos desde `start`.

    width 5: código, siglas, votos, % votos, electos   (totales)
    width 4: código, siglas, votos, % votos            (municipios)
    Las posiciones sin usar llegan con código 0000 y se descartan.
    """
    out = []
    for i in range(start, len(fields) - width + 1, width):
        code = fields[i].strip()
        siglas = fields[i + 1].strip()
        if not code or code == "0000" or not siglas:
            continue
        out.append({
            "code": code,
            "siglas": siglas,
            "votes": _i(fields[i + 2]),
            "pct": _i(fields[i + 3]),
            "seats": _i(fields[i + 4]) if width == 5 else 0,
        })
    return out


def _counts(f, o):
    """Bloque común de recuento que empieza en el campo «número de mesas»."""
    return {
        "mesas": _i(f[o]),
        "census": _i(f[o + 1]),
        "censo_escrutado": _i(f[o + 2]),
        "scrutiny_pct": _i(f[o + 3]),
        "total_voters": _i(f[o + 4]),
        "participation_pct": _i(f[o + 5]),
        "abstention": _i(f[o + 6]),
        "abstention_pct": _i(f[o + 7]),
        "blancos": _i(f[o + 8]),
        "blancos_pct": _i(f[o + 9]),
        "nulos": _i(f[o + 10]),
        "nulos_pct": _i(f[o + 11]),
    }


def parse_escrutinio_totales(raw):
    """getEscrutinioTotales (manual 3.2). Un dict por registro TO / CM / PR.

    Campos: 1 fecha · 2 tipo (TO/CM/PR) · 3 comunidad · 4 provincia · 5 «9» ·
    6 nombre · 7-18 recuento · 19 diputados a elegir · 20 cód. última
    candidatura · 21 cód. candidatura más próxima · 22 votos faltantes ·
    23 tabla de 80 candidaturas (5 campos cada una).
    """
    out = []
    for f in _records(raw, 22):
        rec = {
            "timestamp": f[0].strip(),
            "type": f[1].strip(),
            "ccaa": f[2].strip(),
            "prov": f[3].strip(),
            "name": f[5].strip(),
            "seats": _i(f[18]),
            "cod_ultima": f[19].strip(),
            "cod_proxima": f[20].strip(),
            "votos_faltantes": _i(f[21]),
            "parties": _parties(f, 22, 5),
        }
        rec.update(_counts(f, 6))
        out.append(rec)
    return out


def parse_escrutinio_municipios(raw):
    """getEscrutinioMunicipios (manual 3.2). Municipios y distritos.

    Campos: 1 fecha · 2 comunidad · 3 provincia · 4 «9» · 5 municipio ·
    6 distrito («99» = total del municipio) · 7 nombre · 8-9 «99» ·
    10-21 recuento · 22 tabla de 80 candidaturas (4 campos cada una).
    """
    out = []
    for f in _records(raw, 21):
        rec = {
            "timestamp": f[0].strip(),
            "ccaa": f[1].strip(),
            "prov": f[2].strip(),
            "muni": f[4].strip(),
            "district": f[5].strip(),
            "name": f[6].strip(),
            "parties": _parties(f, 21, 4),
        }
        rec.update(_counts(f, 9))
        out.append(rec)
    return out


def parse_avances_totales(raw):
    """getAvancesTotales (manual 3.1). Un dict por registro TO / CM / PR.

    Campos: 1 fecha · 2 tipo · 3 comunidad · 4 provincia · 5 «9» · 6 nombre ·
    7-9 mesas (totales, constituidas, suspendidas) · 10-12 censo (ídem) ·
    13 tabla de 2 avances: mesas, censo y % de participación de las mesas
    que han comunicado el avance.
    """
    out = []
    for f in _records(raw, 18):
        avances = []
        for i in range(12, len(f) - 2, 3):
            avances.append({"mesas": _i(f[i]), "census": _i(f[i + 1]), "pct": _i(f[i + 2])})
        out.append({
            "timestamp": f[0].strip(),
            "type": f[1].strip(),
            "ccaa": f[2].strip(),
            "prov": f[3].strip(),
            "name": f[5].strip(),
            "mesas": _i(f[6]),
            "mesas_constituidas": _i(f[7]),
            "mesas_suspendidas": _i(f[8]),
            "census": _i(f[9]),
            "census_constituidas": _i(f[10]),
            "census_suspendidas": _i(f[11]),
            "avances": avances[:2],
        })
    return out


def parse_avances_municipios(raw):
    """getAvancesMunicipios (manual 3.1). Municipios y distritos.

    Campos: 1 fecha · 2 comunidad · 3 provincia · 4 «9» · 5 municipio ·
    6 distrito («99» = municipio) · 7 nombre · 8-9 «99» · 10-12 mesas ·
    13-15 censo · 16 tabla de 2 avances (mesas, censo, % participación).
    """
    out = []
    for f in _records(raw, 21):
        avances = []
        for i in range(15, len(f) - 2, 3):
            avances.append({"mesas": _i(f[i]), "census": _i(f[i + 1]), "pct": _i(f[i + 2])})
        out.append({
            "prov": f[2].strip(),
            "muni": f[4].strip(),
            "district": f[5].strip(),
            "name": f[6].strip(),
            "mesas": _i(f[9]),
            "mesas_constituidas": _i(f[10]),
            "mesas_suspendidas": _i(f[11]),
            "census": _i(f[12]),
            "census_constituidas": _i(f[13]),
            "census_suspendidas": _i(f[14]),
            "avances": avances[:2],
        })
    return out


def parse_candidaturas(raw):
    """getCandidaturas (manual 3.5): código, agrupación, siglas, denominación."""
    out = []
    for f in _records(raw, 3):
        code, siglas = f[0].strip(), f[2].strip()
        if code and siglas:
            out.append({
                "code": code,
                "group": f[1].strip() or code,
                "siglas": siglas,
                "name": f[3].strip() if len(f) > 3 else "",
            })
    return out


# ── Llamadas documentadas ───────────────────────────────────

_C = config.ELECTION_CODE
_PREV = config.PREV_ELECTION_REF


def get_envio():
    """Último número de envío disponible (int)."""
    raw = _get(f"/descargas/csv/data/getEnvio/{_C}")
    try:
        return int(raw.strip().strip('"'))
    except ValueError:
        raise ApiError(f"número de envío no válido: {raw[:50]!r}")


def get_escrutinio_totales(envio):
    return parse_escrutinio_totales(
        _get(f"/descargas/csv/data/getEscrutinioTotales/{_C}/{envio}"))


def get_escrutinio_municipios(prov, envio):
    return parse_escrutinio_municipios(
        _get(f"/descargas/csv/data/getEscrutinioMunicipios/{_C}/{prov}/{envio}"))


def get_avances_totales(envio):
    return parse_avances_totales(
        _get(f"/descargas/csv/data/getAvancesTotales/{_C}/{envio}"))


def get_avances_municipios(prov, envio):
    return parse_avances_municipios(
        _get(f"/descargas/csv/data/getAvancesMunicipios/{_C}/{prov}/{envio}"))


def get_candidaturas():
    return parse_candidaturas(_get(f"/descargas/csv/fijos/getCandidaturas/{_C}"))


def get_prev_escrutinio_totales():
    return parse_escrutinio_totales(
        _get(f"/descargas/csv/fijos/getEscrutinioTotales/ANT/{_C}/{_PREV}"))


def get_prev_escrutinio_municipios(prov):
    return parse_escrutinio_municipios(
        _get(f"/descargas/csv/fijos/getEscrutinioMunicipios/ANT/{_C}/{prov}/{_PREV}"))


def get_prev_candidaturas():
    return parse_candidaturas(
        _get(f"/descargas/csv/fijos/getCandidaturas/ANT/{_C}/{_PREV}"))
