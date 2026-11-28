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

_V = "v1"  # subir para invalidar lo guardado en disco
_FIXED_TTL = 7 * 24 * 3600

_live_lock = threading.Lock()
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
            _state.update(envio=envio, snapshot=snapshot, municipios={},
                          updated_at=time.time())
            logger.info("Envío %s cargado (fase %s)", envio, snapshot["phase"])
        _state["error"] = ""
        _state["checked_at"] = time.monotonic()
    except api_client.ApiError as exc:
        _state["error"] = str(exc)
        # tras un fallo se espera ERROR_BACKOFF_SECONDS antes de volver a probar
        _state["checked_at"] = (time.monotonic() - config.ENVIO_POLL_SECONDS
                                + config.ERROR_BACKOFF_SECONDS)
        logger.warning("No se pudo refrescar el envío: %s", exc)


def get_live():
    """(snapshot | None, info de estado). Nunca lanza."""
    stale = time.monotonic() - _state["checked_at"] >= config.ENVIO_POLL_SECONDS
    if _state["snapshot"] is None or stale:
        # Si ya hay datos, solo un hilo refresca; el resto sirve lo que hay.
        if _live_lock.acquire(blocking=_state["snapshot"] is None):
            try:
                if (_state["snapshot"] is None
                        or time.monotonic() - _state["checked_at"] >= config.ENVIO_POLL_SECONDS):
                    _refresh()
            finally:
                _live_lock.release()
    return _state["snapshot"], {
        "error": _state["error"],
        "updated_at": _state["updated_at"],
    }


def get_prev():
    """Totales de 2023 (estatal, comunidades y provincias) o None."""
    try:
        return _fixed("prev:totales", lambda: data_transform.build_totales(
            api_client.get_prev_escrutinio_totales(), _prev_catalog()))
    except api_client.ApiError as exc:
        logger.warning("Sin datos de 2023: %s", exc)
        return None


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
