from django.contrib import admin
from django.urls import path, include

urlpatterns = [
    path("admin/", admin.site.urls),
    path("elecciones/", include("elecciones.urls")),
    path("", include("landing.urls")),
]
