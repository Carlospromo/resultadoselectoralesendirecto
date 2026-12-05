"""Acceso a la zona interna: usuarios de INTERNAL_USERS, sesión firmada y límite de intentos.

No usa django.contrib.auth porque el sitio no tiene base de datos persistente: los usuarios se
definen en una variable de entorno con la contraseña ya cifrada (``manage.py clave_interna``).
"""

import functools
import time

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core.cache import cache
from django.shortcuts import redirect
from django.urls import reverse
from django.utils.http import urlencode

SESSION_USER = "interno_usuario"
SESSION_SINCE = "interno_desde"
VENTANA = 15 * 60          # segundos en que cuentan los fallos de entrada
MAX_POR_USUARIO = 10       # fallos por nombre de usuario en la ventana (desde cualquier IP)


def usuarios():
    return getattr(settings, "INTERNAL_USERS", {}) or {}


@functools.lru_cache(maxsize=1)
def _dummy_hash():
    return make_password("no-es-una-clave")


def verificar(usuario, clave):
    """True si el usuario existe y la clave coincide. Tarda lo mismo si el usuario no existe."""
    hashed = usuarios().get((usuario or "").strip().lower())
    if not hashed:
        check_password(clave or "", _dummy_hash())
        return False
    return check_password(clave or "", hashed)


def client_ip(request):
    """IP del cliente. Detrás del proxy de Railway, la última entrada de X-Forwarded-For es la que
    añade el propio proxy (las anteriores las puede escribir el cliente)."""
    fwd = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if fwd:
        return fwd.split(",")[-1].strip()
    return request.META.get("REMOTE_ADDR", "")


def _keys(request, usuario):
    return (f"interno:fallos:ip:{client_ip(request)}", f"interno:fallos:usuario:{(usuario or '').strip().lower()[:64]}")


def bloqueado(request, usuario):
    k_ip, k_user = _keys(request, usuario)
    return (cache.get(k_ip, 0) >= settings.INTERNAL_LOGIN_ATTEMPTS
            or cache.get(k_user, 0) >= MAX_POR_USUARIO)


def registrar_fallo(request, usuario):
    for k in _keys(request, usuario):
        if not cache.add(k, 1, VENTANA):
            try:
                cache.incr(k)
            except ValueError:
                cache.set(k, 1, VENTANA)


def limpiar_fallos(request, usuario):
    cache.delete_many(list(_keys(request, usuario)))


def entrar(request, usuario):
    request.session.cycle_key()          # evita fijación de sesión
    request.session[SESSION_USER] = usuario.strip().lower()
    request.session[SESSION_SINCE] = int(time.time())
    request.session.set_expiry(settings.INTERNAL_SESSION_HOURS * 3600)


def usuario_actual(request):
    u = request.session.get(SESSION_USER)
    desde = request.session.get(SESSION_SINCE, 0)
    if not u or u not in usuarios():
        return None
    if time.time() - desde > settings.INTERNAL_SESSION_HOURS * 3600:
        return None
    return u


def privado(view):
    """Cabeceras de toda página interna: ni caché, ni indexación, ni referer, ni iframes."""
    @functools.wraps(view)
    def wrapper(request, *args, **kwargs):
        resp = view(request, *args, **kwargs)
        resp["Cache-Control"] = "private, no-store, max-age=0"
        resp["Pragma"] = "no-cache"
        resp["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        resp["Referrer-Policy"] = "same-origin"   # con no-referrer, Chrome envía Origin: null y el CSRF rechaza la entrada
        resp["X-Frame-Options"] = "DENY"
        return resp
    return wrapper


def requiere_sesion(view):
    @functools.wraps(view)
    def wrapper(request, *args, **kwargs):
        user = usuario_actual(request)
        if not user:
            if request.session.get(SESSION_USER):
                request.session.flush()
            return redirect(reverse("interno:entrar") + "?" + urlencode({"next": request.get_full_path()}))
        request.interno_usuario = user
        return view(request, *args, **kwargs)
    return privado(wrapper)
