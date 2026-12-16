from django.urls import path
from django.views.generic import RedirectView

from . import views

app_name = "elecciones"

urlpatterns = [
    path("generales-2026/", views.dashboard, name="generales-2026"),
    path("generales-2026/analisis/", views.analisis_page, name="analisis"),
    path("generales-2026/api/analisis", views.api_analisis, name="api-analisis"),
    path("generales-2026/api/data", views.api_data, name="api-data"),
    path("generales-2026/api/prev", views.api_prev, name="api-prev"),
    path("generales-2026/api/history", views.api_history, name="api-history"),
    path("generales-2026/api/municipalities/<str:prov_code>", views.api_municipalities,
         name="api-municipalities"),
    path("generales-2026/api/mesas/<str:prov_code>", views.api_mesas_province, name="api-mesas"),
    path("generales-2026/api/mesas/<str:prov_code>/secciones", views.api_mesas_province_sections,
         name="api-mesas-secciones"),
    path("generales-2026/api/mesas/<str:prov_code>/<str:muni_code>", views.api_mesas_municipality,
         name="api-mesas-municipio"),
    # Dirección antigua del sitio: se conserva solo para no romper enlaces ya compartidos.
    path("castilla-y-leon-2026/",
         RedirectView.as_view(pattern_name="elecciones:generales-2026", permanent=False)),
]
