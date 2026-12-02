# INE: servidor MCP y datos socioeconómicos

Dos formas de usar los datos del Instituto Nacional de Estadística en este repositorio.

## 1. Servidor MCP del INE (para el análisis con asistentes)

`.mcp.json` registra el servidor MCP oficial del INE (<https://github.com/es-ine/mcp>, licencia EUPL-1.2),
fijado al commit `36cba9c` para que no cambie sin revisarlo:

```json
{"mcpServers": {"ine": {"type": "stdio", "command": "uvx",
  "args": ["--from", "git+https://github.com/es-ine/mcp@36cba9c", "ine-mcp"]}}}
```

- Requisito: [`uv`](https://docs.astral.sh/uv/) y Python 3.11 o superior. La primera vez `uvx` descarga y
  construye el paquete (unos segundos); después arranca al momento.
- Claude Code pide permiso para usar los servidores de `.mcp.json` la primera vez que se abre el proyecto.
- No necesita credenciales: la API JSON del INE es pública.
- Cinco herramientas que se llaman en orden: operación → tablas → variables → valores → datos.
  Cada resultado incluye la tabla oficial del INE y los filtros, para citar la fuente.
- Detrás de un proxy con certificado propio, el proceso del MCP debe confiar en él
  (por ejemplo, `SSL_CERT_FILE=/ruta/ca-bundle.crt`).

Ejemplos de preguntas útiles junto con los resultados electorales:

- «Renta neta media por persona en las secciones censales de Getafe en el último año.»
- «Población por municipio de la provincia de Sevilla según el último padrón.»
- «Tasa de paro por provincia en el último trimestre de la EPA.»
- «Electores por municipio en la última publicación mensual del censo electoral.»

## 2. Indicadores por sección censal en la web

El panel «Mesas y secciones censales» cruza cada sección (CUSEC = provincia + municipio + distrito +
sección, el mismo código que usan los ficheros de mesas del Ministerio del Interior) con estos
indicadores del Atlas de Distribución de Renta de los Hogares (ADRH, operación 353):

| Clave | Indicador |
|---|---|
| `renta_persona` | Renta neta media por persona (€) |
| `renta_hogar` | Renta neta media por hogar (€) |
| `renta_mediana_uc` | Mediana de la renta por unidad de consumo (€) |
| `poblacion` | Población |
| `edad_media` | Edad media de la población |
| `pct_menores18` | % de población menor de 18 años |
| `pct_65mas` | % de población de 65 y más años |
| `tam_hogar` | Tamaño medio del hogar |
| `pct_unipersonales` | % de hogares unipersonales |
| `pct_espanola` | % de población española |

`tools/build_ine_data.py` los descarga de la misma API JSON que usa el MCP
(`servicios.ine.es/wstempus/js/ES`): para cada provincia, la tabla «Indicadores de renta media y mediana»
y la de «Indicadores demográficos», último año publicado, indicador a indicador (`tv=<variable>:<valor>`)
porque la tabla completa supera el límite de volumen de la API. Las tablas nacionales se omiten:
la API las rechaza por volumen y sus datos son los mismos que los de las provinciales.

Una sección sin indicadores suele ser nueva o haber cambiado de límites después del último año
publicado por el INE. El panel indica cuántas secciones del municipio tienen dato.
