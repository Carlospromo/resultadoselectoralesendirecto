import json
import logging
import httpx
from django.shortcuts import render
from django.http import JsonResponse

import config
from demo_data import (
    generate_full_demo_data,
    generate_participation_data,
    PARTIES,
    PROVINCES,
)

logger = logging.getLogger(__name__)

# Reusable auth for the electoral API
_api_auth = (config.ELECTORAL_API_USER, config.ELECTORAL_API_PASSWORD)


def _fetch_electoral(path):
    """Fetch data from the Junta electoral API with authentication."""
    if not config.ELECTORAL_BASE_URL:
        return None
    try:
        url = f"{config.ELECTORAL_BASE_URL}{path}"
        resp = httpx.get(url, auth=_api_auth, timeout=10.0)
        resp.raise_for_status()
        return resp.text
    except Exception as e:
        logger.warning("Electoral API request failed: %s", e)
        return None


def _get_envio_number():
    """Get current dispatch number from the API."""
    raw = _fetch_electoral(
        f"/descargas/csv/data/getEnvio/{config.ELECTION_CODE}"
    )
    if raw is not None:
        try:
            return int(raw.strip()), False
        except (ValueError, AttributeError):
            pass
    return None, True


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
    envio, is_demo = _get_envio_number()
    if envio is not None:
        return JsonResponse({"envio": envio, "demo": is_demo})
    # Fallback to demo
    data = generate_full_demo_data()
    return JsonResponse({"envio": data["envio"], "demo": True, "fallback": True})


def api_data(request):
    scrutiny = float(request.GET.get("scrutiny", 85.0))
    scrutiny = max(0, min(100, scrutiny))

    if not config.DEMO_MODE:
        envio, _ = _get_envio_number()
        if envio is not None:
            # Try to fetch live scrutiny data
            raw = _fetch_electoral(
                f"/descargas/csv/data/getEscrutinioTotales/{config.ELECTION_CODE}/{envio}"
            )
            if raw is not None:
                # TODO: Parse CSV into structured data when live data format is confirmed
                # For now, log that we got live data and fall through to demo
                logger.info("Received live data (%d bytes) for envio %d", len(raw), envio)

    # Fallback / demo mode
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
