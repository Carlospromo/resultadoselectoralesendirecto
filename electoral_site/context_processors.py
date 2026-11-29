from django.conf import settings


def site(request):
    """Dirección pública de la página actual, para <link rel="canonical"> y al compartir."""
    domain = getattr(settings, "SITE_DOMAIN", "")
    base = f"https://{domain}" if domain else request.build_absolute_uri("/").rstrip("/")
    return {"SITE_DOMAIN": domain, "CANONICAL_URL": base + request.path}
