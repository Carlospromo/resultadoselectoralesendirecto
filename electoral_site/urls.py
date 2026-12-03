from django.contrib import admin
from django.urls import path, include

from elecciones.views import healthz

urlpatterns = [
    path("admin/", admin.site.urls),
    path("healthz", healthz),
    path("elecciones/", include("elecciones.urls")),
    path("interno/", include("interno.urls")),
    path("", include("landing.urls")),
]
