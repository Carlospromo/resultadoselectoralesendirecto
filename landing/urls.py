from django.urls import path
from . import views

app_name = "landing"

urlpatterns = [
    path("", views.home, name="home"),
    path("como-se-obtienen-los-datos/", views.data_sources, name="como-se-obtienen-los-datos"),
]
