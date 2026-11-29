from django.conf import settings
from django.http import HttpResponsePermanentRedirect


class CanonicalHostMiddleware:
    """Lleva www.<dominio> al dominio sin www, para que haya una sola dirección.

    El dominio de Railway y cualquier otro host se dejan como están (los usa
    la comprobación de vida y sirven de respaldo si falla el DNS).
    """

    def __init__(self, get_response):
        self.get_response = get_response
        self.domain = getattr(settings, "SITE_DOMAIN", "")

    def __call__(self, request):
        host = request.META.get("HTTP_HOST", "").split(":")[0].lower()
        if self.domain and host == "www." + self.domain:
            return HttpResponsePermanentRedirect(f"https://{self.domain}{request.get_full_path()}")
        return self.get_response(request)
