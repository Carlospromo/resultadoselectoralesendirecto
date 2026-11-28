from django.shortcuts import render


def home(request):
    elections = [
        {
            "title": "Elecciones Generales 2026",
            "date": "29 de noviembre de 2026",
            "description": "Elecciones al Congreso de los Diputados. Sigue el recuento en directo en toda Espa\u00f1a: resultados por comunidad, provincia y municipio, mapa interactivo y comparativa con 2023.",
            "url_name": "elecciones:generales-2026",
            "status": "active",
            "region_code": "ES",
            "seats": 350,
        },
    ]
    return render(request, "landing/home.html", {"elections": elections})


def data_sources(request):
    return render(request, "landing/data_sources.html")
