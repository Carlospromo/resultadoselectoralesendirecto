import json
import logging
from datetime import datetime

from django.shortcuts import render
from django.http import JsonResponse

import config
from demo_data import PARTIES
from elecciones import api_client, cache, data_transform

logger = logging.getLogger(__name__)


def dashboard(request):
    app_config = {
        "refresh_interval": config.REFRESH_INTERVAL,
        "total_seats": config.TOTAL_SEATS,
        "provinces": config.PROVINCES,
        "seats_per_province": config.SEATS_PER_PROVINCE,
        "mapbox_token": config.MAPBOX_TOKEN,
    }
    return render(request, "elecciones/dashboard.html", {
        "config_json": json.dumps(app_config),
    })


def api_envio(request):
    envio = api_client.get_envio()
    if envio is not None:
        return JsonResponse({"envio": envio})
    return JsonResponse(
        {"error": "No se pudo obtener el número de envío de la API electoral"},
        status=503,
    )


def api_data(request):
    envio = api_client.get_envio()
    if envio is None:
        return JsonResponse(
            {"error": "API electoral no disponible"},
            status=503,
        )

    # Fetch current 2026 scrutiny
    escrutinio_rows = api_client.get_escrutinio_totales(envio)
    result_2026 = data_transform.transform_escrutinio(escrutinio_rows)

    if result_2026 is None:
        return JsonResponse(
            {"error": "No hay datos de escrutinio disponibles"},
            status=503,
        )

    # 2022 historical data: read from cache (SQLite), fallback to live API
    result_2022 = cache.get_2022_totals()
    municipalities_2022 = cache.get_all_2022_municipalities()

    # Fetch 2026 municipality data for all provinces
    municipalities_2026 = {}
    for prov_code in config.PROVINCES:
        muni_rows = api_client.get_escrutinio_municipios(prov_code, envio)
        if muni_rows:
            municipalities_2026[prov_code] = data_transform.transform_municipios(
                muni_rows, prov_code
            )

    # Compute last seat analysis
    last_seat = data_transform.compute_last_seat(result_2026["provinces"])

    timestamp = datetime.now().strftime("%y%m%d%H%M")

    data = {
        "timestamp": timestamp,
        "envio": envio,
        "phase": "escrutinio",
        "community_2026": result_2026["community"],
        "community_2022": (
            result_2022["community"]
            if result_2022
            else {"parties": [], "total_seats": config.TOTAL_SEATS}
        ),
        "provinces_2026": result_2026["provinces"],
        "provinces_2022": result_2022["provinces"] if result_2022 else {},
        "municipalities": municipalities_2026,
        "municipalities_2022": municipalities_2022,
        "last_seat": last_seat,
        "parties": PARTIES,
    }

    return JsonResponse({"data": data})


def api_participation(request):
    envio = api_client.get_envio()
    if envio is None:
        return JsonResponse(
            {"error": "API electoral no disponible"},
            status=503,
        )

    avances_rows = api_client.get_avances_totales(envio)
    phases = data_transform.transform_avances(avances_rows)

    return JsonResponse({"phases": phases})


def api_municipalities(request, prov_code):
    if prov_code not in config.PROVINCES:
        return JsonResponse({"error": "Provincia no válida"}, status=400)

    envio = api_client.get_envio()
    if envio is None:
        return JsonResponse(
            {"error": "API electoral no disponible"},
            status=503,
        )

    muni_rows = api_client.get_escrutinio_municipios(prov_code, envio)
    municipalities = data_transform.transform_municipios(muni_rows, prov_code)

    return JsonResponse({
        "municipalities": municipalities,
        "province": config.PROVINCES.get(prov_code, ""),
    })


def api_config(request):
    return JsonResponse({
        "refresh_interval": config.REFRESH_INTERVAL,
        "total_seats": config.TOTAL_SEATS,
        "provinces": config.PROVINCES,
        "seats_per_province": config.SEATS_PER_PROVINCE,
        "parties": [
            {
                "code": p["code"],
                "siglas": p["siglas"],
                "nombre": p["nombre"],
                "color": p["color"],
            }
            for p in PARTIES
        ],
    })
