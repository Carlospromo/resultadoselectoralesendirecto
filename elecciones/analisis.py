"""Datos del análisis postelectoral (ficheros estáticos generados por tools/informe/pipeline.py).

Dos orígenes:

* **Público**: ``elecciones/data/analisis/`` (en el repositorio). ``manifest.json`` lista cada
  fichero con su suma SHA-256, las cifras de control del informe y la conciliación de recuentos.
* **Interno**: ``settings.INTERNAL_DATA_DIR`` (fuera del repositorio, que es público). Solo lo leen
  las vistas de la zona interna, que exigen sesión.

Aquí solo se leen ficheros: la web no recalcula nada del análisis.
"""

import functools
import json
import os
import re

from django.conf import settings

PUBLIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "analisis")
PUBLICOS = ("nacional", "territorios", "transferencias", "escenarios")
INTERNOS = ("pp_estrategia", "prioritarias", "atipicas", "escenarios_campana", "melilla")
_PROV_RE = re.compile(r"^(0[1-9]|[1-4][0-9]|5[0-2])$")


def _read(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


@functools.lru_cache(maxsize=8)
def _publico(name):
    return _read(os.path.join(PUBLIC_DIR, name + ".json"))


def manifest():
    return _publico("manifest")


def publico(name):
    """nacional, territorios, transferencias o escenarios; None si no se ha exportado."""
    if name not in PUBLICOS:
        raise KeyError(name)
    return _publico(name)


@functools.lru_cache(maxsize=64)
def secciones(prov):
    """Resultados por sección de una provincia, como lista de dicts (columnas de manifest)."""
    if not _PROV_RE.match(prov or ""):
        return None
    return _read(os.path.join(PUBLIC_DIR, "secciones", f"{prov}.json"))


# Tipología de barrios del análisis (tools/informe/analisis_secciones.py)
TIPOS = {"rural_env": "Rural envejecido", "rural": "Rural y pueblos", "muy_acomodado": "Urbano muy acomodado",
         "acomodado": "Urbano acomodado",
         "medio_alto": "Urbano medio-alto", "joven": "Barrio joven y familiar", "medio": "Urbano medio",
         "inmigracion": "Barrio de inmigración", "popular": "Periferia popular"}


@functools.lru_cache(maxsize=64)
def por_seccion(prov):
    """{cusec: {"typ", "typ2", "dec", "decp", "pred", "res"}} del análisis público: tipo de barrio (y tipo
    alternativo si la sección está en la frontera entre dos), decil de renta nacional y provincial, % PP
    esperado por el perfil de la sección (modelo con efectos de provincia) y desvío (real − esperado)."""
    out = {}
    for r in filas(prov):
        d = {k: r.get(k) for k in ("typ", "typ2", "dec", "decp", "pred", "res")}
        if any(v is not None for v in d.values()):
            out[r["id"]] = d
    return out


def filas(prov):
    data = secciones(prov)
    if not data:
        return []
    cols = data["columnas"]
    return [dict(zip(cols, r)) for r in data["filas"]]


# ── zona interna ──

def internal_dir():
    return getattr(settings, "INTERNAL_DATA_DIR", None)


@functools.lru_cache(maxsize=16)
def _interno(path, mtime):
    return _read(path)


def interno(name):
    """Fichero interno o None si no está disponible en este servidor. Solo para vistas con sesión."""
    if name not in INTERNOS and name != "manifest":
        raise KeyError(name)
    base = internal_dir()
    if not base:
        return None
    path = os.path.join(base, name + ".json")
    try:
        mtime = os.stat(path).st_mtime_ns
    except OSError:
        return None          # no se guarda en caché: en cuanto se suba el fichero, se lee
    return _interno(path, mtime)   # un fichero nuevo (otra fecha) se vuelve a leer sin reiniciar


def internos_disponibles():
    base = internal_dir()
    if not base or not os.path.isdir(base):
        return {}
    return {n: os.path.getsize(os.path.join(base, n + ".json")) for n in INTERNOS
            if os.path.exists(os.path.join(base, n + ".json"))}


def clear_cache():
    for f in (_publico, secciones, por_seccion, _interno):
        f.cache_clear()
    from elecciones import agregados   # import tardío: agregados importa este módulo
    agregados.clear_cache()
