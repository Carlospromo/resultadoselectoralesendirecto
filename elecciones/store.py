"""Caché en servidor de los datos electorales.

Los navegadores NUNCA provocan peticiones directas a la API del Ministerio:
piden a este servidor y este solo sale a la API cuando hace falta.

  · En directo: cada ENVIO_POLL_SECONDS (como mucho) se consulta getEnvio; solo
    si el número de envío cambia se descargan totales y avances. Los
    municipios se descargan por provincia, bajo demanda, una vez por envío
    (siempre con el mismo número de envío que los totales, como pide el manual).
  · 2023 y candidaturas: ficheros fijos; se guardan en la caché de Django
    (en disco, compartida entre procesos) y no se vuelven a pedir.

Si la API falla se sigue sirviendo el último dato bueno.
"""

import logging
import threading
import time

from django.core.cache import cache

import config
from elecciones import api_client, data_transform, prev_avances
from elecciones.parties import Catalog

logger = logging.getLogger(__name__)

EXPECTED_HOST = "prensa.29neleccionesgenerales.es"

_V = "v1"  # subir para invalidar lo guardado en disco
_FIXED_TTL = 7 * 24 * 3600

_key_locks_guard = threading.Lock()
_key_locks = {}

_state = {
    "envio": None,
    "snapshot": None,      # salida de build_totales + envio
    "checked_at": 0.0,     # monotonic de la última consulta de envío
    "updated_at": None,    # time.time() del último snapshot bueno
    "error": "",
    "municipios": {},      # prov -> datos del envío actual
    "avances_muni": {},    # prov -> (envío, registros de avances municipales)
    "catalog": None,
    "catalog_at": 0.0,
}


def _lock_for(key):
    with _key_locks_guard:
        return _key_locks.setdefault(key, threading.Lock())


def _fixed(key, loader):
    """Dato fijo: memoria de disco → API (una sola vez)."""
    full = f"elecciones:{_V}:{config.ELECTION_CODE}:{key}"
    value = cache.get(full)
    if value is not None:
        return value
    with _lock_for(full):
        value = cache.get(full)
        if value is None:
            value = loader()
            cache.set(full, value, _FIXED_TTL)
    return value


def _catalog():
    """Candidaturas 2026. Se refresca cada hora por si cambian antes del día D."""
    now = time.monotonic()
    if _state["catalog"] is None or now - _state["catalog_at"] > 3600:
        try:
            _state["catalog"] = Catalog(api_client.get_candidaturas())
            _state["catalog_at"] = now
        except api_client.ApiError as exc:
            logger.warning("No se pudo leer getCandidaturas: %s", exc)
            if _state["catalog"] is None:
                return Catalog()  # se resolverá por siglas
    return _state["catalog"]


def _prev_catalog():
    return Catalog(_fixed("prev:candidaturas", api_client.get_prev_candidaturas))


def _refresh():
    """Consulta el envío y, si ha cambiado, descarga totales y avances."""
    try:
        envio = api_client.get_envio()
        if envio != _state["envio"] or _state["snapshot"] is None:
            catalog = _catalog()
            records = api_client.get_escrutinio_totales(envio)
            try:
                avances = api_client.get_avances_totales(envio)
            except api_client.ApiError as exc:
                logger.warning("Sin avances para el envío %s: %s", envio, exc)
                avances = None
            snapshot = data_transform.build_totales(
                records, catalog, avances, prev_avances.load())
            if snapshot is None:
                raise api_client.ApiError(f"envío {envio} sin registro de total estatal")
            snapshot["envio"] = envio
            _remember(envio, data_transform.build_history_record(envio, records, catalog, avances))
            _state.update(envio=envio, snapshot=snapshot, municipios={},
                          updated_at=time.time())
            logger.info("Envío %s cargado (fase %s)", envio, snapshot["phase"])
        _state["error"] = ""
        _state["checked_at"] = time.monotonic()
    except api_client.ApiError as exc:
        _state["error"] = str(exc)
        logger.warning("No se pudo refrescar el envío: %s", exc)


def diagnostics():
    """Estado para /healthz: qué está configurado y cuál fue el último error (sin secretos)."""
    from urllib.parse import urlparse
    host = urlparse(config.ELECTORAL_BASE_URL).hostname or ""
    hints = []
    if not config.ELECTORAL_API_USER or not config.ELECTORAL_API_PASSWORD:
        hints.append("Faltan las variables ELECTORAL_API_USER y/o ELECTORAL_API_PASSWORD.")
    if host != EXPECTED_HOST:
        hints.append(f"ELECTORAL_BASE_URL apunta a {host!r}; para el 29N debe ser https://{EXPECTED_HOST} "
                     "(o borrar la variable).")
    if config.ELECTION_CODE != "2":
        hints.append(f"ELECTION_CODE vale {config.ELECTION_CODE!r}; para el Congreso debe ser 2 (o borrar la variable).")
    error = _state["error"]
    if "401" in error:
        hints.append("La API rechaza las credenciales (401): revisar usuario y contraseña.")
    if "403" in error:
        hints.append("La API devuelve 403: puede ser un bloqueo por IP del servidor; contactar con soporte de la API.")
    return {
        "api_host": host,
        "api_user_configured": bool(config.ELECTORAL_API_USER),
        "api_password_configured": bool(config.ELECTORAL_API_PASSWORD),
        "election_code": config.ELECTION_CODE,
        "envio": _state["envio"],
        "has_data": _state["snapshot"] is not None,
        "updated_at": _state["updated_at"],
        "last_error": error,
        "hints": hints,
    }


# ── Histórico envío a envío ──
# Cada envío se resume una vez y se guarda en la caché de disco (compartida
# entre procesos). Los envíos anteriores a la puesta en marcha se recuperan de
# la propia API, que permite pedir cualquier número de envío, poco a poco.
_history = {}            # envío -> resumen (o None si la API ya no lo sirve)
_BACKFILL_PER_ROUND = 3  # envíos antiguos que se piden por vuelta, como mucho


def _hist_key(envio):
    return f"elecciones:{_V}:{config.ELECTION_CODE}:hist:{envio}"


def _remember(envio, record):
    _history[envio] = record
    if record is not None:
        cache.set(_hist_key(envio), record, _FIXED_TTL)


def _backfill():
    current = _state["envio"]
    if current is None:
        return
    counting = _state["snapshot"]["phase"] != "previo"
    fetched = 0
    for envio in range(current - 1, 0, -1):          # primero los más recientes
        if envio in _history:
            continue
        record = cache.get(_hist_key(envio))
        if record is None:
            if fetched >= _BACKFILL_PER_ROUND:
                break
            fetched += 1
            try:
                avances = api_client.get_avances_totales(envio)
                # antes del escrutinio los totales van a cero: no hace falta pedirlos
                records = api_client.get_escrutinio_totales(envio) if counting else []
            except api_client.ApiBlocked:
                break
            except api_client.ApiError as exc:
                logger.info("Envío %s no recuperable: %s", envio, exc)
                _history[envio] = None
                continue
            record = data_transform.build_history_record(envio, records, _catalog(), avances)
            _remember(envio, record)
        else:
            _history[envio] = record


def get_history():
    """(resúmenes ordenados por envío, nº de envíos anteriores aún por recuperar)."""
    current = _state["envio"] or 0
    data = [r for n, r in sorted(_history.items()) if r is not None and n <= current]
    pending = sum(1 for n in range(1, current) if n not in _history)
    return data, pending


_thread = None
_thread_guard = threading.Lock()
_first_attempt = threading.Event()
_wake = threading.Event()
_IDLE_SECONDS = 600


def _loop():
    """Hilo de refresco: es el único que habla con la API para los datos en directo.

    Las peticiones web nunca esperan a la API: leen lo último que haya. Si
    nadie visita la web durante un rato, el hilo deja de consultar.
    """
    while True:
        if time.monotonic() - _state.get("last_request", 0.0) < _IDLE_SECONDS:
            try:
                _refresh()
            except Exception as exc:  # un fallo inesperado no debe matar el hilo
                logger.exception("Error inesperado al refrescar")
                _state["error"] = f"error interno: {type(exc).__name__}: {exc}"
            _first_attempt.set()
            try:
                _backfill()
            except Exception:
                logger.exception("Error al recuperar envíos anteriores")
        delay = config.ERROR_BACKOFF_SECONDS if _state["error"] else config.ENVIO_POLL_SECONDS
        _wake.wait(max(5, delay))
        _wake.clear()


def _ensure_thread():
    global _thread
    if _thread is not None and _thread.is_alive():
        return
    with _thread_guard:
        if _thread is None or not _thread.is_alive():
            _thread = threading.Thread(target=_loop, name="refresco-envio", daemon=True)
            _thread.start()


def get_live():
    """(snapshot | None, info de estado). Nunca lanza ni espera a la API."""
    now = time.monotonic()
    was_idle = now - _state.get("last_request", 0.0) >= _IDLE_SECONDS
    _state["last_request"] = now
    _ensure_thread()
    if was_idle:
        _wake.set()
    if _state["snapshot"] is None:
        _first_attempt.wait(timeout=8)   # solo en el arranque, y como mucho 8 s
    return _state["snapshot"], {
        "error": _state["error"],
        "updated_at": _state["updated_at"],
    }


def get_prev():
    """Totales de 2023 (estatal, comunidades y provincias) o None."""
    try:
        prev = _fixed("prev:totales", lambda: data_transform.build_totales(
            api_client.get_prev_escrutinio_totales(), _prev_catalog()))
    except api_client.ApiError as exc:
        logger.warning("Sin datos de 2023: %s", exc)
        return None
    return _with_residentes(prev)


def _with_residentes(prev):
    """Añade a cada territorio de 2023 el censo y la participación solo de
    residentes en España (`cer`), para comparar con los datos de la jornada,
    que no incluyen a los residentes en el extranjero."""
    res = prev_avances.load_residentes()
    if not prev or not res:
        return prev

    def add(territory, pair):
        if territory is not None and pair and pair[0] > 0:
            census, voters = pair
            part = round(voters / census * 10000)
            territory["cer"] = {"census": census, "total_voters": voters,
                                "participation_pct": part, "abstention_pct": 10000 - part}

    add(prev.get("national"), res.get("national"))
    for level in ("communities", "provinces"):
        for code, territory in prev.get(level, {}).items():
            add(territory, res.get(level, {}).get(code))
    return prev


def _avances_municipios(prov, envio, phase):
    """Avances municipales. Solo cambian durante la jornada: con el escrutinio
    ya en marcha se reutiliza lo último descargado y no se vuelve a pedir."""
    entry = _state["avances_muni"].get(prov)
    if entry is not None and (entry[0] == envio or phase != "previo"):
        return entry[1]
    try:
        records = api_client.get_avances_municipios(prov, envio)
    except api_client.ApiError as exc:
        logger.warning("Sin avances municipales de %s (envío %s): %s", prov, envio, exc)
        return entry[1] if entry else None
    _state["avances_muni"][prov] = (envio, records)
    return records


def get_municipios(prov):
    """Municipios de una provincia: envío actual y 2023."""
    snapshot, _ = get_live()
    current, envio = None, None
    if snapshot is not None:
        envio = snapshot["envio"]
        with _lock_for(f"muni:{prov}"):
            entry = _state["municipios"].get(prov)
            if entry is None or entry[0] != envio:
                try:
                    records = api_client.get_escrutinio_municipios(prov, envio)
                    data = data_transform.build_municipios(
                        records, _catalog(),
                        _avances_municipios(prov, envio, snapshot["phase"]),
                        prev_avances.load())
                    if _state["envio"] == envio:
                        _state["municipios"][prov] = (envio, data)
                    entry = (envio, data)
                except api_client.ApiError as exc:
                    logger.warning("Sin municipios de %s (envío %s): %s", prov, envio, exc)
            if entry is not None:
                envio, current = entry
    try:
        prev = _fixed(f"prev:municipios:{prov}", lambda: data_transform.build_municipios(
            api_client.get_prev_escrutinio_municipios(prov), _prev_catalog()))
    except api_client.ApiError as exc:
        logger.warning("Sin municipios 2023 de %s: %s", prov, exc)
        prev = None
    return {"envio": envio, "current": current, "prev": prev}
