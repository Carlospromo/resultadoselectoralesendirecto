from django.shortcuts import render


def home(request):
    elections = [
        {
            "title": "Elecciones Castilla y Le\u00f3n 2026",
            "date": "15 de marzo de 2026",
            "description": "Elecciones a las Cortes de Castilla y Le\u00f3n. Sigue el recuento en directo con hemiciclo, mapa interactivo y an\u00e1lisis completo.",
            "url_name": "elecciones:castilla-y-leon-2026",
            "status": "active",
            "region_code": "CyL",
            "seats": 82,
        },
    ]
    return render(request, "landing/home.html", {"elections": elections})


def data_sources(request):
    return render(request, "landing/data_sources.html")
