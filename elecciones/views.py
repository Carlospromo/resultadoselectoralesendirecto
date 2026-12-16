import functools
import logging
import re

from django.http import JsonResponse
from django.shortcuts import render
from django.templatetags.static import static
from django.views.decorators.cache import cache_control
from django.views.decorators.http import require_GET

import config
from elecciones import agregados, analisis, api_client, mesas, prev_avances, store

logger = logging.getLogger(__name__)


def json_errors(view):
    """Las rutas de datos responden siempre JSON, también ante un fallo inesperado."""
    @functools.wraps(view)
    def wrapper(request, *args, **kwargs):
        try:
            return view(request, *args, **kwargs)
        except Exception as exc:
            logger.exception("Error en %s", request.path)
            return JsonResponse(
                {"error": "Error interno del servidor", "detail": f"{type(exc).__name__}: {exc}"},
                status=500,
            )
    return wrapper


_PROV_RE = re.compile(r"^(0[1-9]|[1-4][0-9]|5[0-2])$")


@require_GET
def dashboard(request):
    app_config = {
        "refresh_interval": config.REFRESH_INTERVAL,
        "total_seats": config.TOTAL_SEATS,
        "year": config.ELECTION_YEAR,
        "prev_year": config.PREV_ELECTION_YEAR,
        "avance_labels": config.AVANCE_LABELS,
        "mapbox_token": config.MAPBOX_TOKEN,
        "api_base": request.path.rstrip("/"),
        "geo_provinces": static("elecciones/data/provinces.geojson"),
        "geo_municipalities": static("elecciones/data/municipalities/"),
        "geo_districts": static("elecciones/data/districts/"),
        "geo_sections": static("elecciones/data/sections/"),
        "district_provinces": config.DISTRICT_PROVINCES,
        "election_date": config.ELECTION_DATE_ISO,
        "schedule": config.ELECTION_SCHEDULE,
        "home_url": "/",
    }
    return render(request, "elecciones/dashboard.html", {
        "app_config": app_config,
        "livestream_id": config.LIVESTREAM_YOUTUBE_ID,
        "year": config.ELECTION_YEAR,
        "prev_year": config.PREV_ELECTION_YEAR,
    })


@require_GET
@json_errors
@cache_control(public=True, max_age=10)
def api_data(request):
    """Datos en directo: total estatal, comunidades, provincias y último escaño."""
    snapshot, info = store.get_live()
    if snapshot is None:
        return JsonResponse(
            {"error": "Todavía no hay datos de la API electoral", "detail": info["error"],
             "hints": store.diagnostics()["hints"]},
            status=503,
        )
    return JsonResponse({
        "data": snapshot,
        "stale": bool(info["error"]),
        "updated_at": info["updated_at"],
    })


@require_GET
@json_errors
@cache_control(public=True, max_age=15)
def api_history(request):
    """Evolución envío a envío (total estatal)."""
    store.get_live()   # arranca el hilo de refresco si hiciera falta
    data, pending = store.get_history()
    return JsonResponse({"data": data, "pending": pending})


@require_GET
@json_errors
@cache_control(public=True, max_age=3600)
def api_prev(request):
    """Resultados de la convocatoria anterior (fijos)."""
    prev = store.get_prev()
    if prev is None:
        return JsonResponse({"error": "Datos de 2023 no disponibles"}, status=503)
    return JsonResponse({"data": prev, "participation_history": prev_avances.load_historico()})


@require_GET
@json_errors
@cache_control(public=True, max_age=10)
def api_municipalities(request, prov_code):
    if not _PROV_RE.match(prov_code):
        return JsonResponse({"error": "Provincia no válida"}, status=400)
    data = store.get_municipios(prov_code)
    if data["current"] is None and data["prev"] is None:
        return JsonResponse({"error": "Datos municipales no disponibles"}, status=503)
    return JsonResponse(data)


_MUNI_RE = re.compile(r"^\d{5}$")


@require_GET
@json_errors
@cache_control(public=True, max_age=300)
def api_mesas_province(request, prov_code):
    """Municipios de la provincia con mesas publicadas (fichero de mesas)."""
    if not _PROV_RE.match(prov_code):
        return JsonResponse({"error": "Provincia no válida"}, status=400)
    data = mesas.province_summary(prov_code)
    if data is None:
        return JsonResponse({"error": "El fichero de mesas de esta provincia aún no está publicado"}, status=503)
    return JsonResponse(data)


@require_GET
@json_errors
@cache_control(public=True, max_age=300)
def api_mesas_province_sections(request, prov_code):
    """Todas las secciones de la provincia con sus indicadores del INE (sin mesas)."""
    if not _PROV_RE.match(prov_code):
        return JsonResponse({"error": "Provincia no válida"}, status=400)
    data = mesas.province_sections(prov_code)
    if data is None:
        return JsonResponse({"error": "El fichero de mesas de esta provincia aún no está publicado"}, status=503)
    return JsonResponse(data)


@require_GET
@json_errors
@cache_control(public=True, max_age=300)
def api_mesas_municipality(request, prov_code, muni_code):
    """Secciones censales y mesas de un municipio, con indicadores del INE."""
    if not _PROV_RE.match(prov_code) or not _MUNI_RE.match(muni_code) or muni_code[:2] != prov_code:
        return JsonResponse({"error": "Municipio no válido"}, status=400)
    data = mesas.municipality(prov_code, muni_code)
    if data is None:
        return JsonResponse({"error": "El fichero de mesas de esta provincia aún no está publicado"}, status=503)
    return JsonResponse(data)


_AMBITO_RE = re.compile(r"^(es|ccaa-\d{2}|prov-\d{2})?$")


@require_GET
def analisis_page(request):
    """Página «Análisis»: cómo se reparte el voto según el perfil de las secciones."""
    m = analisis.manifest() or {}
    return render(request, "elecciones/analisis.html", {
        "app_config": {"api": request.path.rstrip("/").rsplit("/", 1)[0] + "/api/analisis",
                       "secciones_url": request.path.rstrip("/").rsplit("/", 1)[0] + "/#sec-secciones"},
        "year": config.ELECTION_YEAR,
        "prev_year": config.PREV_ELECTION_YEAR,
        "envio": m.get("envio"),
        "ambitos": agregados.ambitos(),
    })


@require_GET
@json_errors
@cache_control(public=True, max_age=3600)
def api_analisis(request):
    """Agregados públicos del análisis para España, una comunidad (ccaa-XX) o una provincia (prov-XX)."""
    ambito = request.GET.get("ambito", "es")
    if not _AMBITO_RE.match(ambito):
        return JsonResponse({"error": "Ámbito no válido"}, status=400)
    data = agregados.resumen(ambito)
    if data is None:
        return JsonResponse({"error": "Sin datos para ese ámbito"}, status=404)
    return JsonResponse(data)


@require_GET
def healthz(request):
    """Comprobación de vida (la usa Railway): no sale a la API ni da detalles del servicio.

    El estado de la API y de los datos se ve en la zona interna, con sesión."""
    return JsonResponse({"ok": True})
