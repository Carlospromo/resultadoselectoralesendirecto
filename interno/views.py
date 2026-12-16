import json
import logging
import os
import tempfile
import zipfile

from django.conf import settings
from django.contrib.auth.hashers import PBKDF2PasswordHasher

from django.http import Http404, JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from elecciones import analisis, api_client, store

from . import auth

logger = logging.getLogger(__name__)


def _destino(request, raw):
    home = reverse("interno:inicio")
    if raw and raw.startswith(home) and url_has_allowed_host_and_scheme(
            raw, allowed_hosts={request.get_host()}, require_https=request.is_secure()):
        return raw
    return home


@require_http_methods(["GET", "POST"])
@csrf_protect
@auth.privado
def entrar(request):
    nxt = request.POST.get("next") or request.GET.get("next") or ""
    if auth.usuario_actual(request):
        return redirect(_destino(request, nxt))
    ctx = {"next": nxt, "configurada": bool(auth.usuarios()), "error": None, "usuario": ""}
    status = 200
    if request.method == "POST":
        usuario = (request.POST.get("usuario") or "").strip()[:64]
        clave = request.POST.get("clave") or ""
        ctx["usuario"] = usuario
        if auth.bloqueado(request, usuario):
            ctx["error"] = "Demasiados intentos fallidos. Espera unos minutos y vuelve a probar."
            status = 429
            logger.warning("Zona interna: entrada bloqueada (%s)", auth.client_ip(request))
        elif auth.verificar(usuario, clave):
            auth.limpiar_fallos(request, usuario)
            auth.entrar(request, usuario)
            logger.info("Zona interna: entra %s", usuario.lower())
            return redirect(_destino(request, nxt))
        else:
            auth.registrar_fallo(request, usuario)
            ctx["error"] = "Usuario o contraseña incorrectos."
            status = 401
            logger.warning("Zona interna: fallo de entrada (%s)", auth.client_ip(request))
    return render(request, "interno/entrar.html", ctx, status=status)


@require_POST
@csrf_protect
@auth.privado
def salir(request):
    request.session.flush()
    return redirect("interno:entrar")


def _estado():
    pub = analisis.manifest() or {}
    intl = analisis.interno("manifest") or {}
    return {
        "publico": pub,
        "interno": intl,
        "disponibles": analisis.internos_disponibles(),
        "fallos": [c for c in pub.get("comprobaciones", []) if not c["ok"]],
        "mismo_envio": bool(pub) and bool(intl) and pub.get("envio") == intl.get("envio")
        and pub.get("generado") == intl.get("generado"),
    }


@require_GET
@auth.requiere_sesion
def inicio(request):
    est = _estado()
    return render(request, "interno/inicio.html", {
        **est, "usuario": request.interno_usuario, "nombres": NOMBRES,
        "cifras": [(CIFRAS.get(k, k), v) for k, v in (est["publico"].get("cifras_control") or {}).items()],
        "cifras_int": [(CIFRAS.get(k, k), v) for k, v in (est["interno"].get("cifras_control") or {}).items()],
        "data_dir_ok": bool(est["disponibles"]),
        "servicio": {"api": api_client.status(), "datos": store.diagnostics()},
    })


@require_GET
@auth.requiere_sesion
def api_datos(request, nombre):
    """Fichero interno completo (JSON) para las páginas de la zona interna."""
    if nombre not in analisis.INTERNOS:
        raise Http404
    data = analisis.interno(nombre)
    if data is None:
        return JsonResponse({"error": "Datos internos no disponibles en este servidor"}, status=503)
    return JsonResponse(data, json_dumps_params={"ensure_ascii": False})


def _espacial(nombre="resumen"):
    path = os.path.join(settings.BASE_DIR, "elecciones", "data", "espacial", nombre + ".json")
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


@require_GET
@auth.requiere_sesion
def espacial(request):
    """Malla común de secciones (día 1 del modelo espacial): equivalencias entre años y su validación."""
    r = _espacial()
    serie = _espacial("serie_congreso")
    ine = _espacial("ine_malla")
    cat = _espacial("catastro")
    ctx = {"usuario": request.interno_usuario, "r": r, "serie": serie, "ine": ine, "cat": cat}
    if ine:
        ctx["ine_fallos"] = [c for c in ine["comprobaciones"] if not c["ok"]]
        ctx["ine_correctas"] = sum(c["ok"] for c in ine["comprobaciones"])
    if serie:
        ctx["serie_fallos"] = [c for c in serie["comprobaciones"] if not c["ok"]]
        ctx["bloques"] = list(serie["bloques"])
    if r:
        ctx["fallos"] = [c for c in r["comprobaciones"] if not c["ok"] and c["obligatoria"]]
        ctx["avisos"] = [c for c in r["comprobaciones"] if not c["ok"] and not c["obligatoria"]]
        ctx["correctas"] = sum(c["ok"] for c in r["comprobaciones"])
        ctx["clases"] = ["identica", "retocada", "recodificada", "fusionada", "dividida", "redibujada"]
        ctx["mapa"] = {p: q["pct_desde_corte"] for p, q in r["estabilidad"]["provincias"].items()}
    return render(request, "interno/espacial.html", ctx)


def _revision_mesas():
    path = os.path.join(settings.BASE_DIR, "elecciones", "data", "historico", "revision.json")
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


@require_GET
@auth.requiere_sesion
def mesas_historicas(request):
    """Resultados por mesa cargados (Congreso, municipales y europeas) y su revisión técnica."""
    rev = _revision_mesas()
    elecciones = []
    for clave, e in ((rev or {}).get("elecciones") or {}).items():
        fallos = [c for c in e["comprobaciones"] if not c["ok"]]
        elecciones.append({**e, "clave": clave, "graves": [c for c in fallos if c["grave"]],
                           "avisos": [c for c in fallos if not c["grave"]],
                           "correctas": len(e["comprobaciones"]) - len(fallos)})
    return render(request, "interno/mesas.html", {"usuario": request.interno_usuario, "elecciones": elecciones})


NOMBRES = {
    "pp_estrategia": "Estrategia del PP: bisagra, frágiles, competencia con VOX y bastiones",
    "prioritarias": "Secciones prioritarias A/B y votos potenciales",
    "atipicas": "Mesas a revisar en el escrutinio general",
    "escenarios_campana": "Escenarios de campaña y coste por escaño",
    "melilla": "Melilla, mesa a mesa",
}

CIFRAS = {
    "escanos_pp": "Escaños del PP", "escanos_psoe": "Escaños del PSOE", "escanos_vox": "Escaños de VOX",
    "escanos_derecha": "Escaños de la derecha", "escanos_total": "Escaños en total", "votos_pp": "Votos del PP",
    "pct_pp": "% del PP (votos válidos)", "participacion": "Participación (%)", "secciones": "Secciones",
    "secciones_comparables": "Secciones comparables con 2023", "pct_censo_comparable": "% del censo comparable",
    "retencion_pp": "Retención del voto PP de 2023 (%)", "pp_primera_2026": "Secciones con el PP primero (comparables, 2026)",
    "pp_primera_2023": "Secciones con el PP primero (2023)", "pp_gana_secciones": "Secciones que gana el PP",
    "pp_pierde_secciones": "Secciones que pierde el PP", "mesas_analizadas": "Mesas analizadas",
    "bisagra": "Secciones bisagra", "bisagra_votos": "Votos para ganar las bisagra", "fragiles": "Secciones frágiles",
    "prioridad_a": "Secciones de prioridad A", "prioridad_b": "Secciones de prioridad B",
    "votos_potenciales_a": "Votos potenciales (A)", "votos_potenciales_ab": "Votos potenciales (A+B)",
    "avisos_mesa": "Avisos de mesa", "casos_mesa": "Casos de mesa a revisar",
}


@require_GET
@auth.privado
def clave(request):
    """Genera en el navegador la entrada de INTERNAL_USERS (PBKDF2-SHA256 con WebCrypto, como Django).

    La contraseña no sale del navegador: la página no envía nada al servidor."""
    return render(request, "interno/clave.html", {"iteraciones": PBKDF2PasswordHasher.iterations})


SUBIDA_MAX = 60 * 1024 * 1024      # tamaño máximo descomprimido del conjunto de ficheros internos


def _ficheros_subidos(subidos):
    """{nombre: bytes} a partir de un ZIP o de JSON sueltos; ValueError con el motivo si algo no vale."""
    permitidos = {n + ".json" for n in analisis.INTERNOS} | {"manifest.json"}
    out = {}
    for f in subidos:
        if f.size > SUBIDA_MAX:
            raise ValueError(f"{f.name}: demasiado grande")
        if f.name.lower().endswith(".zip"):
            try:
                z = zipfile.ZipFile(f)
            except zipfile.BadZipFile:
                raise ValueError(f"{f.name}: no es un ZIP válido")
            with z:
                total = 0
                for info in z.infolist():
                    if info.is_dir():
                        continue
                    nombre = os.path.basename(info.filename)
                    if nombre.startswith(".") or info.filename.startswith("__MACOSX"):
                        continue          # restos del compresor de macOS
                    if nombre not in permitidos:
                        raise ValueError(f"{info.filename}: no es un fichero interno conocido")
                    total += info.file_size
                    if total > SUBIDA_MAX:
                        raise ValueError(f"{f.name}: demasiado grande una vez descomprimido")
                    out[nombre] = z.read(info)
        elif f.name in permitidos:
            out[f.name] = f.read()
        else:
            raise ValueError(f"{f.name}: no es un fichero interno conocido")
    if not out:
        raise ValueError("No se ha recibido ningún fichero")
    for nombre, data in out.items():
        try:
            json.loads(data.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise ValueError(f"{nombre}: no es un JSON válido")
    return out


@require_http_methods(["GET", "POST"])
@csrf_protect
@auth.requiere_sesion
def subir_datos(request):
    """Sube los ficheros internos (ZIP o JSON) al directorio de datos internos (el volumen en Railway)."""
    base = analisis.internal_dir()
    ctx = {"usuario": request.interno_usuario, "base": base, "error": None, "escritos": None,
           "permitidos": sorted(list(analisis.INTERNOS) + ["manifest"])}
    status = 200
    if request.method == "POST":
        try:
            datos = _ficheros_subidos(request.FILES.getlist("ficheros"))
            os.makedirs(base, exist_ok=True)
            for nombre, data in datos.items():
                fd, tmp = tempfile.mkstemp(dir=base, prefix=".subida-")
                with os.fdopen(fd, "wb") as fh:
                    fh.write(data)
                os.replace(tmp, os.path.join(base, nombre))   # atómico: nunca queda un fichero a medias
            analisis.clear_cache()
            ctx["escritos"] = sorted(datos)
            logger.info("Zona interna: %s sube %s", request.interno_usuario, ", ".join(sorted(datos)))
        except ValueError as e:
            ctx["error"], status = str(e), 400
        except OSError as e:
            ctx["error"], status = f"No se puede escribir en {base}: {e.strerror}", 500
            logger.error("Zona interna: fallo al escribir en %s: %s", base, e)
    ctx["disponibles"] = analisis.internos_disponibles()
    return render(request, "interno/subir.html", ctx, status=status)
