import json
from django.shortcuts import render
from django.http import JsonResponse

import config
from demo_data import (
    generate_full_demo_data,
    generate_participation_data,
    PARTIES,
    PROVINCES,
)


def dashboard(request):
    app_config = {
        "refresh_interval": config.REFRESH_INTERVAL,
        "demo_mode": config.DEMO_MODE,
        "total_seats": config.TOTAL_SEATS,
        "provinces": config.PROVINCES,
        "seats_per_province": config.SEATS_PER_PROVINCE,
    }
    return render(request, "elecciones/dashboard.html", {
        "config_json": json.dumps(app_config),
    })


def api_envio(request):
    data = generate_full_demo_data()
    return JsonResponse({"envio": data["envio"], "demo": True})


def api_data(request):
    scrutiny = float(request.GET.get("scrutiny", 85.0))
    scrutiny = max(0, min(100, scrutiny))
    data = generate_full_demo_data(scrutiny_target=scrutiny)
    return JsonResponse({"data": data, "demo": True})


def api_participation(request):
    data = generate_participation_data()
    return JsonResponse({"phases": data, "demo": True})


def api_municipalities(request, prov_code):
    data = generate_full_demo_data()
    munis = data["municipalities"].get(prov_code, [])
    return JsonResponse({
        "municipalities": munis,
        "province": PROVINCES.get(prov_code, ""),
        "demo": True,
    })


def api_config(request):
    return JsonResponse({
        "refresh_interval": config.REFRESH_INTERVAL,
        "demo_mode": config.DEMO_MODE,
        "total_seats": config.TOTAL_SEATS,
        "provinces": config.PROVINCES,
        "seats_per_province": config.SEATS_PER_PROVINCE,
        "parties": [
            {"code": p["code"], "siglas": p["siglas"], "nombre": p["nombre"], "color": p["color"]}
            for p in PARTIES
        ],
        "base_url": config.ELECTORAL_BASE_URL or None,
    })
