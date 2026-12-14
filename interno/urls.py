from django.urls import path

from . import views

app_name = "interno"

urlpatterns = [
    path("", views.inicio, name="inicio"),
    path("entrar/", views.entrar, name="entrar"),
    path("salir/", views.salir, name="salir"),
    path("espacial/", views.espacial, name="espacial"),
    path("mesas/", views.mesas_historicas, name="mesas"),
    path("clave/", views.clave, name="clave"),
    path("datos/", views.subir_datos, name="subir-datos"),
    path("api/<str:nombre>", views.api_datos, name="api-datos"),
]
