"""Superficie pública: /healthz sin detalles, sin administrador de Django y con HSTS en HTTPS."""

from django.test import SimpleTestCase, override_settings


@override_settings(ALLOWED_HOSTS=["testserver"])
class SuperficiePublicaTests(SimpleTestCase):
    def test_healthz_solo_ok(self):
        r = self.client.get("/healthz")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json(), {"ok": True})

    def test_sin_admin(self):
        for url in ("/admin/", "/admin/login/"):
            self.assertEqual(self.client.get(url).status_code, 404, url)

    @override_settings(SECURE_HSTS_SECONDS=3600)
    def test_hsts_en_https(self):
        r = self.client.get("/healthz", secure=True)
        self.assertEqual(r["Strict-Transport-Security"], "max-age=3600")
        self.assertNotIn("Strict-Transport-Security", self.client.get("/healthz"))
