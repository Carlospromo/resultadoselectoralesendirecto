"""Configuración del panel electoral (Elecciones Generales 29N 2026 · Congreso).

Todo lo sensible se lee de variables de entorno; aquí no hay credenciales.
"""

import os


def _int(name, default):
    try:
        return int(os.getenv(name, default))
    except (TypeError, ValueError):
        return default


# ── API de descargas para medios (Ministerio del Interior) ──
ELECTORAL_BASE_URL = os.getenv(
    "ELECTORAL_BASE_URL", "https://prensa.29neleccionesgenerales.es"
).rstrip("/")
ELECTORAL_API_USER = os.getenv("ELECTORAL_API_USER", "")
ELECTORAL_API_PASSWORD = os.getenv("ELECTORAL_API_PASSWORD", "")
# El manual pide que el User-Agent no vaya vacío.
ELECTORAL_USER_AGENT = os.getenv(
    "ELECTORAL_USER_AGENT", "resultadoselectoralesendirecto/2.0 (panel de resultados)"
)

# Código de elección: 2 = Congreso (3 = Senado, no implementado)
ELECTION_CODE = os.getenv("ELECTION_CODE", "2")
# Referencia de la convocatoria anterior (julio de 2023)
PREV_ELECTION_REF = os.getenv("PREV_ELECTION_REF", "07-23")
ELECTION_YEAR = 2026
PREV_ELECTION_YEAR = 2023
ELECTION_DATE_ISO = "2026-11-29"
TOTAL_SEATS = 350

# Horas de los avances de participación (tabla de 2 elementos del manual)
AVANCE_LABELS = ["14:00", "18:00"]

# Avances NACIONALES de la convocatoria anterior a esas mismas horas, en
# centésimas y separados por comas (p. ej. "4048,5312"). La API no los ofrece:
# si se indican, el panel muestra la diferencia directa hora a hora.
PREV_AVANCES = [
    int(x) for x in os.getenv("PREV_AVANCES", "").replace(" ", "").split(",") if x.isdigit()
]

# ── Protección frente al límite de la API (3.000 peticiones / 5 min por IP) ──
# Cada cuántos segundos, como mucho, se consulta getEnvio (por proceso).
ENVIO_POLL_SECONDS = _int("ENVIO_POLL_SECONDS", 20)
# Tope propio de peticiones por proceso y ventana, muy por debajo del límite.
RATE_LIMIT_MAX = _int("RATE_LIMIT_MAX", 500)
RATE_LIMIT_WINDOW = _int("RATE_LIMIT_WINDOW", 300)
# Tras un 401/403 no se reintenta hasta pasado este tiempo (segundos).
AUTH_BACKOFF_SECONDS = _int("AUTH_BACKOFF_SECONDS", 600)
# Tras otros errores (5xx, red) se espera esto antes de volver a probar.
ERROR_BACKOFF_SECONDS = _int("ERROR_BACKOFF_SECONDS", 30)

# ── Frontend ──
# Segundos entre refrescos del navegador (contra NUESTRO servidor, no la API).
REFRESH_INTERVAL = _int("REFRESH_INTERVAL", 30)
# Nº máximo de candidaturas por municipio que se envían al navegador.
MUNICIPALITY_MAX_PARTIES = _int("MUNICIPALITY_MAX_PARTIES", 8)
# Token público de Mapbox (los "pk." van siempre al navegador). Si se deja
# vacío se usan las teselas de CARTO.
MAPBOX_TOKEN = os.getenv(
    "MAPBOX_TOKEN",
    "pk.eyJ1IjoiY2FybG9zcHJvbW8iLCJhIjoiY2pyMjFvZHFnMDdwNTQzbzk0c3ZhYmQ2aCJ9.EVBx0r8czWr8Q94KQPazbQ",
)
# ID del vídeo de YouTube de la emisión en directo (vacío = se oculta el panel)
LIVESTREAM_YOUTUBE_ID = os.getenv("LIVESTREAM_YOUTUBE_ID", "")
