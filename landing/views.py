from django.shortcuts import render
from django.templatetags.static import static
from django.urls import reverse

import config


def home(request):
    dashboard = reverse("elecciones:generales-2026")
    home_config = {
        "dashboard": dashboard,
        "api_base": dashboard.rstrip("/"),
        "geo_provinces": static("elecciones/data/provinces.geojson"),
        "election_date": config.ELECTION_DATE_ISO,
        "schedule": config.ELECTION_SCHEDULE,
        "year": config.ELECTION_YEAR,
        "prev_year": config.PREV_ELECTION_YEAR,
        "total_seats": config.TOTAL_SEATS,
    }
    return render(request, "landing/home.html", {
        "home_config": home_config,
        "dashboard": dashboard,
        "year": config.ELECTION_YEAR,
        "prev_year": config.PREV_ELECTION_YEAR,
    })


def data_sources(request):
    return render(request, "landing/data_sources.html")
