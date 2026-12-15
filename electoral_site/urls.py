from django.urls import path, include

from elecciones.views import healthz

urlpatterns = [
    path("healthz", healthz),
    path("elecciones/", include("elecciones.urls")),
    path("interno/", include("interno.urls")),
    path("", include("landing.urls")),
]
