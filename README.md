# Elecciones a las Cortes de Castilla y León 2026 — Dashboard Electoral

Dashboard interactivo en tiempo real para el seguimiento de la noche electoral del 15 de marzo de 2026.

## Características

- **Auto-refresh** cada 30 segundos con toggle on/off
- **6 KPIs en tiempo real**: escrutado, participación, censo, abstención, nulos, blancos
- **Tabla de resultados** por candidatura con barras de distribución y escaños
- **Hemiciclo parlamentario** semicircular con reparto de 82 escaños
- **Seguimiento del último escaño** por provincia (D'Hondt)
- **Mapa interactivo** de provincias con Leaflet + CARTO dark tiles
- **Buscador de municipios** por provincia con partido ganador
- **Comparativa 2022 vs 2026** con variación en pp y votos
- **Detalle por provincia** con tabla de resultados y KPIs
- **Modo demo** con datos ficticios cuando no hay conexión al servidor electoral
- **Análisis de pactos** con cálculo de mayorías

## Stack tecnológico

| Componente | Tecnología |
|---|---|
| Backend | Python 3.11 + FastAPI |
| Frontend | HTML5, CSS3 (custom), JavaScript vanilla |
| Mapas | Leaflet.js + CARTO dark basemap |
| Gráficos | Canvas API (hemiciclo), Chart.js |
| Despliegue | Railway / Docker |

## Instalación local

```bash
# Clonar e instalar
cd elecciones-cyl
pip install -r requirements.txt

# Copiar configuración
cp .env.example .env

# Ejecutar (modo demo)
python app.py
```

Acceder a `http://localhost:8000`

## Despliegue en Railway

1. Crear nuevo proyecto en [railway.app](https://railway.app)
2. Conectar repositorio GitHub o subir código
3. Configurar variables de entorno:
   - `DEMO_MODE=false` (para noche electoral)
   - `ELECTORAL_BASE_URL=https://tu-servidor-electoral.es` (URL base del API)
   - `REFRESH_INTERVAL=30`
4. Railway detecta automáticamente el `Procfile` y despliega
5. Configurar dominio personalizado en Settings → Domains

## Configuración para noche electoral

Cuando el servidor electoral esté disponible, configurar:

```env
ELECTORAL_BASE_URL=https://servidor-electoral.jcyl.es
DEMO_MODE=false
```

El dashboard consultará automáticamente:
- `GET /descargas/csv/data/getEnvio/508` — número de envío actual
- `GET /descargas/csv/data/getEscrutinioTotales/508/{numEnv}` — escrutinio por comunidad y provincia
- `GET /descargas/csv/data/getEscrutinioMunicipios/508/{codPrv}/{numEnv}` — escrutinio por municipios
- `GET /descargas/csv/data/getAvancesTotales/508/{numEnv}` — avances de participación
- `GET /descargas/csv/fijos/getEscrutinioTotales/ANT/508/02-22` — resultados 2022

Si la conexión falla, el dashboard cambia automáticamente a modo demo.

## Estructura del proyecto

```
elecciones-cyl/
├── app.py                  # FastAPI backend
├── config.py               # Configuración
├── demo_data.py            # Generador de datos demo
├── requirements.txt        # Dependencias Python
├── Procfile                # Railway/Heroku
├── railway.json            # Railway config
├── .env.example            # Variables de entorno
├── templates/
│   └── index.html          # Dashboard principal
└── static/
    ├── css/
    │   └── style.css       # Estilos
    └── js/
        └── app.js          # Motor JS del dashboard
```

## Endpoints API

| Ruta | Descripción |
|---|---|
| `GET /` | Dashboard principal |
| `GET /api/envio` | Número de envío actual |
| `GET /api/data` | Datos completos de la elección |
| `GET /api/participation` | Avances de participación |
| `GET /api/municipalities/{prov}` | Municipios por provincia |
| `GET /api/config` | Configuración del dashboard |

## Colores de partidos

| Partido | Color |
|---|---|
| PP | `#1D6FB4` |
| PSOE | `#E30613` |
| VOX | `#63BE21` |
| Soria ¡Ya! | `#8B45A6` |
| UPL | `#7B2D8E` |
| Por Ávila | `#FF8C00` |
| Podemos-IU | `#6B2F6B` |
| Cs | `#EB6109` |

---

*Dashboard desarrollado para el seguimiento electoral de las elecciones autonómicas de Castilla y León 2026.*
