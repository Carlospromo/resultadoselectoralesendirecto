from django.urls import path
from . import views

app_name = "elecciones"

urlpatterns = [
    path("castilla-y-leon-2026/", views.dashboard, name="castilla-y-leon-2026"),
    path("castilla-y-leon-2026/api/envio", views.api_envio, name="api-envio"),
    path("castilla-y-leon-2026/api/data", views.api_data, name="api-data"),
    path("castilla-y-leon-2026/api/participation", views.api_participation, name="api-participation"),
    path("castilla-y-leon-2026/api/municipalities/<str:prov_code>", views.api_municipalities, name="api-municipalities"),
    path("castilla-y-leon-2026/api/config", views.api_config, name="api-config"),
]
