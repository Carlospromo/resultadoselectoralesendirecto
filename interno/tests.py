"""Zona interna: nadie entra sin usuario, los intentos están limitados y nada se cachea ni indexa."""

import json
import os
import shutil
import tempfile
import time
from io import StringIO
from unittest import mock

from django.contrib.auth.hashers import check_password, make_password
from django.core.cache import cache
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, override_settings
from django.urls import reverse

from electoral_site.settings import _internal_users
from elecciones import analisis
from interno.templatetags.humanize_es import es_num

HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]   # rápido, solo en pruebas
LOCMEM = {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache"}}


@override_settings(PASSWORD_HASHERS=HASHERS, CACHES=LOCMEM, INTERNAL_LOGIN_ATTEMPTS=5, INTERNAL_SESSION_HOURS=8,
                   SESSION_COOKIE_SECURE=False, CSRF_COOKIE_SECURE=False)
class AccesoTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.tmp = tempfile.mkdtemp()
        with open(os.path.join(self.tmp, "pp_estrategia.json"), "w", encoding="utf-8") as f:
            json.dump({"swing": {"n": 1}}, f)
        with open(os.path.join(self.tmp, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump({"generado": "x", "envio": "y", "cifras_control": {"bisagra": 1}}, f)
        self.over = override_settings(INTERNAL_USERS={"ana": make_password("clave-larga-de-prueba")},
                                      INTERNAL_DATA_DIR=self.tmp)
        self.over.enable()
        analisis.clear_cache()

    def tearDown(self):
        self.over.disable()
        shutil.rmtree(self.tmp)
        analisis.clear_cache()

    def entrar(self, usuario="ana", clave="clave-larga-de-prueba", **extra):
        return self.client.post(reverse("interno:entrar"), {"usuario": usuario, "clave": clave, **extra})

    def assertPrivado(self, resp):
        self.assertIn("no-store", resp["Cache-Control"])
        self.assertIn("private", resp["Cache-Control"])
        self.assertIn("noindex", resp["X-Robots-Tag"])
        self.assertEqual(resp["Referrer-Policy"], "same-origin")

    def test_anonimo_no_entra(self):
        for url in (reverse("interno:inicio"), reverse("interno:api-datos", args=["pp_estrategia"])):
            r = self.client.get(url)
            self.assertEqual(r.status_code, 302, url)
            self.assertTrue(r["Location"].startswith(reverse("interno:entrar") + "?next="), url)
            self.assertNotIn(b"swing", r.content)
            self.assertPrivado(r)

    def test_pagina_de_entrada(self):
        r = self.client.get(reverse("interno:entrar"))
        self.assertEqual(r.status_code, 200)
        self.assertPrivado(r)
        self.assertContains(r, "csrfmiddlewaretoken")
        self.assertContains(r, 'name="robots" content="noindex')

    def test_clave_incorrecta(self):
        r = self.entrar(clave="otra")
        self.assertEqual(r.status_code, 401)
        self.assertContains(r, "incorrectos", status_code=401)
        r = self.entrar(usuario="nadie")
        self.assertEqual(r.status_code, 401)
        self.assertEqual(self.client.get(reverse("interno:inicio")).status_code, 302)

    def test_entra_y_ve_datos(self):
        r = self.entrar(usuario=" ANA ")
        self.assertRedirects(r, reverse("interno:inicio"), fetch_redirect_response=False)
        r = self.client.get(reverse("interno:inicio"))
        self.assertEqual(r.status_code, 200)
        self.assertPrivado(r)
        self.assertContains(r, "Cifras de control")
        self.assertContains(r, "ana")
        self.assertContains(r, "Estado del servicio")
        r = self.client.get(reverse("interno:api-datos", args=["pp_estrategia"]))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"swing": {"n": 1}})
        self.assertPrivado(r)
        cookie = self.client.cookies["sessionid"]
        self.assertTrue(cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Lax")

    def test_api_ficheros(self):
        self.entrar()
        self.assertEqual(self.client.get(reverse("interno:api-datos", args=["prioritarias"])).status_code, 503)
        self.assertEqual(self.client.get(reverse("interno:api-datos", args=["manifest"])).status_code, 404)
        self.assertEqual(self.client.get(reverse("interno:api-datos", args=["..%2Fsecret"])).status_code, 404)

    def test_datos_subidos_sin_reiniciar(self):
        self.entrar()
        url = reverse("interno:api-datos", args=["prioritarias"])
        self.assertEqual(self.client.get(url).status_code, 503)
        path = os.path.join(self.tmp, "prioritarias.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"v": 1}, f)
        self.assertEqual(self.client.get(url).json(), {"v": 1})
        with open(path, "w", encoding="utf-8") as f:
            json.dump({"v": 2}, f)
        os.utime(path, ns=(time.time_ns() + 10**9, time.time_ns() + 10**9))
        self.assertEqual(self.client.get(url).json(), {"v": 2})

    def test_pagina_espacial(self):
        url = reverse("interno:espacial")
        self.assertEqual(self.client.get(url).status_code, 302)          # sin sesión, a la entrada
        self.entrar()
        with mock.patch("interno.views._espacial", return_value=None):
            r = self.client.get(url)
        self.assertContains(r, "No hay resumen de la malla")
        self.assertPrivado(r)
        resumen = {
            "malla": 2026, "secciones_malla": 3, "generado": "2026-12-05T00:00:00+00:00",
            "anios": [{"anio": 2026, "secciones": 3, "pct_clases": {"identica": 100.0}, "dudosas": 0, "reparadas": 0,
                       "codigos_no_validos": 0}],
            "comprobaciones": [{"nombre": "2026: pesos suman 1", "ok": True, "detalle": "", "obligatoria": True},
                               {"nombre": "Comparables <b>", "ok": False, "detalle": "98 %", "obligatoria": True}],
            "estabilidad": {"hist": {"2026": 3}, "corte": 2011, "provincias": {"28": {"pct_desde_corte": 87.5}}},
            "censo_2023": {}, "eleccion_29n": {}, "contraste_web": {"por_clase": {}}, "control": {}, "municipios": [],
        }
        with mock.patch("interno.views._espacial", side_effect=lambda n="resumen": resumen if n == "resumen" else None):
            r = self.client.get(url)
        self.assertContains(r, "1 comprobaciones obligatorias fallan")
        self.assertContains(r, "Comparables &lt;b&gt;")
        self.assertContains(r, '"28": 87.5')
        self.assertContains(self.client.get(reverse("interno:inicio")), url)
        ine = {"malla": 2026, "fuente": "INE · ADRH", "descargado": "2026-12-07T00:00:00+00:00", "aproximados": [],
               "anios": [{"anio": 2023, "cartografia": 2024, "secciones_origen": 3, "secciones_malla": 3, "malla_sin_datos": 0,
                          "malla_sin_renta": 1, "poblacion": 1000, "fuera": {},
                          "medias": {"renta_persona": 15000.5, "renta_hogar": 40000, "edad_media": 44.2}}],
               "comprobaciones": [{"nombre": "ADRH 2023: población conservada", "ok": True, "detalle": "", "obligatoria": True}]}
        cat = {"fuente": "Catastro", "variables": {"provincias": ["31"], "por_provincia": {"31": {"secciones": 2, "viviendas": 1500, "sin_viviendas": 0}}},
               "validacion": {"divisiones": 10, "error_superficie_pct": 26.7, "error_viviendas_pct": 14.2,
                              "divisiones_cercanas": 3, "error_superficie_cercanas_pct": 23.2, "error_viviendas_cercanas_pct": 8.6,
                              "metodo_elegido": "viviendas", "nota": "n", "anios": [{"anio": 2016, "divisiones": 10,
                              "error_superficie_pct": 26.7, "error_viviendas_pct": 14.2, "mejora_viviendas": 7, "desfase_medio_anios": 4.1}]},
               "contraste_censo": {"periodo_censo": 2011, "fuente_censo": "INE tabla 3457", "catastro": 1500, "censo": 1200,
                                   "ratio": 1.25, "ratio_mediana": 1.25, "fuera_de_rango": [], "nota": "n"}}
        datos = {"resumen": resumen, "ine_malla": ine, "catastro": cat}
        with mock.patch("interno.views._espacial", side_effect=lambda n="resumen": datos.get(n)):
            r = self.client.get(url)
        self.assertContains(r, "Día 3")
        self.assertContains(r, "15.000")
        self.assertContains(r, "1 de 1 comprobaciones correctas")
        self.assertContains(r, "Día 4")
        self.assertContains(r, "14,2 %")
        self.assertContains(r, "Contraste con el censo de viviendas del INE (2011)")

    def test_pagina_mesas_historicas(self):
        url = reverse("interno:mesas")
        self.assertEqual(self.client.get(url).status_code, 302)
        self.entrar()
        with mock.patch("interno.views._revision_mesas", return_value=None):
            self.assertContains(self.client.get(url), "No hay elecciones cargadas")
        e = {"fichero": "02201911_MESA.zip", "fecha": "2019-11-10", "mesas": 2, "secciones": 1, "municipios": 1,
             "nacional": {"censo_escrutinio_con_cera": 10, "votantes": 7, "participacion_pct": 70.0, "escanos": {"PSOE": 120},
                          "votos_candidaturas": 6, "blancos": 1, "nulos": 0},
             "cera": {"censo": 1, "votantes": 0}, "sin_cera": {"participacion_pct": 77.78}, "geografia": None,
             "anomalias": {"mesas_sin_votantes": []},
             "comprobaciones": [{"nombre": "Escaños: 350 en total", "ok": True, "detalle": "", "grave": True},
                                {"nombre": "Avances", "ok": False, "detalle": "3 mesas", "grave": False}]}
        with mock.patch("interno.views._revision_mesas", return_value={"elecciones": {"201911": e}}):
            r = self.client.get(url)
        self.assertContains(r, "2019-11-10")
        self.assertContains(r, "correcta")
        self.assertContains(r, "1 avisos")
        self.assertPrivado(r)
        m = {**e, "eleccion": "municipales", "titulo": "Municipales", "fichero": "04202305_MESA.zip", "fecha": "2023-05-28",
             "concejales": {"total": 16, "municipios_dhondt": 2, "municipios_sin_concejales": 0}}
        with mock.patch("interno.views._revision_mesas", return_value={"elecciones": {"201911": e, "municipales_202305": m}}):
            r = self.client.get(url)
        self.assertContains(r, "Municipales · 2023-05-28")
        self.assertContains(r, "Concejales (cabecera nacional)")
        self.assertContains(r, "Congreso · 2019-11-10")

    def test_pagina_crear_usuario(self):
        r = self.client.get(reverse("interno:clave"))
        self.assertEqual(r.status_code, 200)
        self.assertPrivado(r)
        self.assertContains(r, "crypto.subtle.deriveBits")
        self.assertNotContains(r, "<form method=\"post\"")     # la contraseña no se envía al servidor

    def _zip(self, ficheros):
        import io
        import zipfile
        from django.core.files.uploadedfile import SimpleUploadedFile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            for n, d in ficheros.items():
                z.writestr(n, d)
        return SimpleUploadedFile("datos_internos.zip", buf.getvalue(), content_type="application/zip")

    def test_subir_datos_internos(self):
        url = reverse("interno:subir-datos")
        r = self.client.post(url, {"ficheros": self._zip({"melilla.json": "{}"})})
        self.assertEqual(r.status_code, 302)                     # sin sesión no se sube nada
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "melilla.json")))
        self.entrar()
        self.assertContains(self.client.get(url), "pp_estrategia.json")
        r = self.client.post(url, {"ficheros": self._zip({"datos/melilla.json": '{"a": 1}', "__MACOSX/._melilla.json": "x",
                                                          "manifest.json": '{"envio": "z"}'})})
        self.assertContains(r, "Guardados: manifest.json, melilla.json")
        self.assertPrivado(r)
        with open(os.path.join(self.tmp, "melilla.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f), {"a": 1})
        self.assertEqual(self.client.get(reverse("interno:api-datos", args=["melilla"])).json(), {"a": 1})
        for malo, motivo in (({"otro.json": "{}"}, "no es un fichero interno"), ({"atipicas.json": "{roto"}, "no es un JSON"),
                             ({"../../atipicas.py": "x"}, "no es un fichero interno")):
            r = self.client.post(url, {"ficheros": self._zip(malo)})
            self.assertContains(r, motivo, status_code=400)
        self.assertFalse(os.path.exists(os.path.join(self.tmp, "atipicas.json")))
        self.assertEqual(sorted(os.listdir(self.tmp)), ["manifest.json", "melilla.json", "pp_estrategia.json"])

    def test_limite_de_intentos(self):
        for _ in range(5):
            self.assertEqual(self.entrar(clave="mal").status_code, 401)
        r = self.entrar()   # ni con la clave buena mientras dura el bloqueo
        self.assertEqual(r.status_code, 429)
        self.assertEqual(self.client.get(reverse("interno:inicio")).status_code, 302)
        cache.clear()
        self.assertEqual(self.entrar().status_code, 302)

    def test_limite_por_usuario_desde_varias_ip(self):
        for i in range(10):
            r = self.client.post(reverse("interno:entrar"), {"usuario": "ana", "clave": "mal"}, REMOTE_ADDR=f"10.0.0.{i}")
            self.assertEqual(r.status_code, 401)
        r = self.client.post(reverse("interno:entrar"), {"usuario": "ana", "clave": "clave-larga-de-prueba"},
                             REMOTE_ADDR="10.0.1.1")
        self.assertEqual(r.status_code, 429)

    def test_ip_tras_el_proxy(self):
        # la última entrada la escribe el proxy: falsear las anteriores no esquiva el límite
        for i in range(5):
            self.client.post(reverse("interno:entrar"), {"usuario": f"u{i}", "clave": "mal"},
                             HTTP_X_FORWARDED_FOR=f"1.2.3.{i}, 9.9.9.9")
        r = self.client.post(reverse("interno:entrar"), {"usuario": "ana", "clave": "clave-larga-de-prueba"},
                             HTTP_X_FORWARDED_FOR="5.5.5.5, 9.9.9.9")
        self.assertEqual(r.status_code, 429)

    def test_next_sin_redireccion_abierta(self):
        for nxt in ("https://evil.example/", "//evil.example/", "/elecciones/generales-2026/"):
            self.client.post(reverse("interno:salir"))
            cache.clear()
            r = self.entrar(next=nxt)
            self.assertEqual(r["Location"], reverse("interno:inicio"), nxt)
        self.client.post(reverse("interno:salir"))
        r = self.entrar(next=reverse("interno:api-datos", args=["pp_estrategia"]))
        self.assertEqual(r["Location"], reverse("interno:api-datos", args=["pp_estrategia"]))

    def test_salir(self):
        self.entrar()
        self.assertEqual(self.client.get(reverse("interno:salir")).status_code, 405)
        r = self.client.post(reverse("interno:salir"))
        self.assertEqual(r.status_code, 302)
        self.assertEqual(self.client.get(reverse("interno:inicio")).status_code, 302)

    def test_sesion_caducada(self):
        self.entrar()
        s = self.client.session
        s["interno_desde"] = int(time.time()) - 9 * 3600
        s.save()
        self.client.cookies["sessionid"] = s.session_key
        self.assertEqual(self.client.get(reverse("interno:inicio")).status_code, 302)

    def test_usuario_retirado(self):
        self.entrar()
        with override_settings(INTERNAL_USERS={"luis": make_password("x" * 12)}):
            self.assertEqual(self.client.get(reverse("interno:inicio")).status_code, 302)

    def test_cookie_manipulada(self):
        self.entrar()
        self.client.cookies["sessionid"] = self.client.cookies["sessionid"].value[:-2] + "xx"
        self.assertEqual(self.client.get(reverse("interno:inicio")).status_code, 302)

    def test_csrf(self):
        from django.test import Client
        c = Client(enforce_csrf_checks=True)
        r = c.post(reverse("interno:entrar"), {"usuario": "ana", "clave": "clave-larga-de-prueba"})
        self.assertEqual(r.status_code, 403)

    @override_settings(INTERNAL_USERS={})
    def test_sin_usuarios_configurados(self):
        r = self.client.get(reverse("interno:entrar"))
        self.assertContains(r, "no tiene usuarios configurados")
        self.assertEqual(self.entrar().status_code, 401)


@override_settings(PASSWORD_HASHERS=HASHERS)
class UtilidadesTests(SimpleTestCase):
    def test_parseo_de_usuarios(self):
        self.assertEqual(_internal_users(" Ana:md5$a$b , luis:pbkdf2_sha256$1$s$h,mal,:x,y: "),
                         {"ana": "md5$a$b", "luis": "pbkdf2_sha256$1$s$h"})
        self.assertEqual(_internal_users(None), {})

    def test_comando_clave_interna(self):
        out = StringIO()
        with mock.patch("getpass.getpass", side_effect=["Una-clave-bastante-larga-29N"] * 2):
            call_command("clave_interna", "Ana", stdout=out, stderr=StringIO())
        user, _, hashed = out.getvalue().strip().partition(":")
        self.assertEqual(user, "ana")
        self.assertTrue(check_password("Una-clave-bastante-larga-29N", hashed))

    def test_comando_rechaza_claves_debiles(self):
        for claves in (["corta", "corta"], ["Una-clave-bastante-larga", "otra-distinta-larga"]):
            with mock.patch("getpass.getpass", side_effect=claves), self.assertRaises(CommandError):
                call_command("clave_interna", "ana", stdout=StringIO(), stderr=StringIO())
        with self.assertRaises(CommandError):
            call_command("clave_interna", "ana:mal", stdout=StringIO(), stderr=StringIO())

    def test_formato_numeros(self):
        self.assertEqual(es_num(1234567), "1.234.567")
        self.assertEqual(es_num(94.6), "94,6")
        self.assertEqual(es_num(32.95), "32,95")
        self.assertEqual(es_num(True), True)
        self.assertEqual(es_num("x"), "x")
        self.assertEqual(es_num(99.123, 2), "99,12")
        self.assertEqual(es_num(1234.5, 0), "1.234")
        self.assertEqual(es_num(3, 1), "3,0")
