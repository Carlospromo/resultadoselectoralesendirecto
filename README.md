# Resultados Electorales en Directo — Elecciones Generales 29N 2026 (Congreso)

Panel en tiempo real del recuento provisional de las elecciones al Congreso de los
Diputados, con datos de la API de descargas para medios del Ministerio del Interior.

## Qué muestra

- Total estatal, 19 comunidades/ciudades autónomas y 52 circunscripciones (tal cual los publica la API).
- Constitución de mesas (constituidas, pendientes y suspendidas) por comunidad, provincia, municipio
  y distrito, con la cobertura de cada avance.
- Evolución envío a envío del total estatal (mesas constituidas, escrutado, escaños y % de voto);
  los envíos anteriores al arranque se recuperan de la propia API.
- Avances de participación (14:00 y 18:00) durante la jornada.
- Diferencial de participación frente a 2023 en tabla ordenable (comunidad, provincia, municipio o
  distrito), con el voto de 2023 de cada candidatura, y mapa del diferencial.
- Gráfico y tabla comparativa con julio de 2023 (emparejando candidaturas por agrupación).
- Seguimiento del último escaño por provincia (dato oficial de la API).
- Mapa de provincias de toda España, de municipios por provincia y de distritos de las siete
  grandes ciudades (carga bajo demanda),
  para 2026 o 2023, por ganador, participación, % escrutado o % de voto de un partido.
- Mesas y secciones censales: recuento provisional mesa a mesa (ficheros de mesas de la API),
  sumado por sección censal, con mapa de secciones (clases por septiles, intervalos iguales o
  desviación respecto a la media, con leyenda), filtros por distrito censal y, en las 52 capitales de
  provincia, por distrito y barrio; tabla ordenable, avances por mesa e indicadores del INE de cada
  sección (renta, edad, % de mayores de 65 años, % de población española…).
- Correlaciones entre el voto y el Atlas de Distribución de Renta de los Hogares (INE 2024): matriz de
  Pearson, voto por quintiles de cada indicador y gráfico de dispersión, para el municipio filtrado o
  para toda la provincia.

## Arquitectura

```
navegador ──(cada 30 s)──► Django ──(solo si cambia el envío)──► API oficial
```

| Fichero | Función |
|---|---|
| `config.py` | Configuración por variables de entorno (sin credenciales) |
| `elecciones/api_client.py` | Llamadas documentadas y parsers; tope de peticiones y cortacircuitos 401/403 |
| `elecciones/parties.py` | Colores y equivalencias de candidaturas entre convocatorias |
| `elecciones/data_transform.py` | Registros de la API → JSON del panel |
| `elecciones/store.py` | Caché en servidor por número de envío; ficheros fijos (2023) en disco |
| `elecciones/static/elecciones/js/app.js` | Panel (Leaflet + Chart.js) |
| `tools/build_geojson.py` | Genera los GeoJSON a partir de `es-atlas` (IGN, CC-BY 4.0) |
| `tools/build_districts_geojson.py` | Genera los distritos de las siete grandes ciudades a partir de las secciones censales del INE |
| `elecciones/mesas.py` | Ficheros de mesas (`/mesas/getEscrutinio` y `/mesas/getAvances`) → secciones censales |
| `elecciones/ine.py` | Indicadores del INE por sección y municipio (ficheros de `elecciones/data/ine/`) |
| `tools/build_sections_geojson.py` | Genera las secciones censales de toda España (INE, seccionado 2026, desde `.espacial/geom/2026.parquet`), una por provincia |
| `tools/build_ine_data.py` | Descarga del INE el Atlas de Distribución de Renta de los Hogares por sección y municipio |
| `tools/build_barrios.py` | Asigna distrito y barrio (OpenStreetMap, vía Nominatim) a las secciones de las 52 capitales |
| `.mcp.json` | Registra el servidor MCP oficial del INE para los asistentes que trabajan en este repositorio |

### Protección frente al límite de la API (3.000 peticiones / 5 min por IP)

Los visitantes nunca provocan peticiones directas a la API. Por proceso: una consulta a
`getEnvio` cada `ENVIO_POLL_SECONDS` (20 s); totales y avances solo cuando cambia el envío;
municipios una vez por provincia y envío, cuando alguien los pide; 2023 una sola vez; ficheros
de mesas (dos por provincia) solo cuando alguien abre esa provincia, y se guardan 6 horas.
Además hay un tope propio (`RATE_LIMIT_MAX`, 500 por ventana) y, ante un 401/403, no se
reintenta durante `AUTH_BACKOFF_SECONDS` (10 min). Si la API falla se sirve el último dato bueno.

## Puesta en marcha

```bash
pip install -r requirements.txt
cp .env.example .env   # y rellenar ELECTORAL_API_USER / ELECTORAL_API_PASSWORD
```

```bash
DJANGO_DEBUG=true python manage.py runserver
```

Panel en `http://localhost:8000/elecciones/generales-2026/`. Pruebas: `python manage.py test`.

## Despliegue (Railway u otro)

Variables de entorno **obligatorias**: `ELECTORAL_API_USER`, `ELECTORAL_API_PASSWORD`.
Recomendadas: `DJANGO_SECRET_KEY`. El dominio público (`SITE_DOMAIN`, por defecto
`resultadoselectoralesendirecto.es`) se admite siempre con y sin `www`, igual que el dominio de Railway;
`www` redirige al dominio sin `www`. Opcionales: `LIVESTREAM_YOUTUBE_ID`,
`MAPBOX_TOKEN`, `REFRESH_INTERVAL`, `ENVIO_POLL_SECONDS`.

El arranque (`Procfile` / `railway.json`) ejecuta `collectstatic` y gunicorn con 2 procesos y
8 hilos; los estáticos los sirve WhiteNoise. Comprobación de vida en `/healthz` (no sale a la API y solo responde `{"ok": true}`; el estado de la API y del recuento está en la portada de `/interno/`). HSTS activo fuera de DEBUG (`SECURE_HSTS_SECONDS`, por defecto 3600). No hay administrador de Django.
El manual de la API desaconseja desplegar sobre planes gratuitos.

Para la zona interna: `INTERNAL_USERS` (usuarios con la contraseña cifrada) e `INTERNAL_DATA_DIR`
(directorio con los datos internos, por ejemplo un volumen de Railway montado en `/data/interno`).
Con `DJANGO_SECRET_KEY` fija las sesiones sobreviven a los reinicios; sin ella, cada despliegue cierra
todas las sesiones.

## Rutas

| Ruta | Descripción |
|---|---|
| `/` | Portada: concepto de la web, hemiciclo y mapa con datos reales, cuenta atrás y accesos a cada vista |
| `/elecciones/generales-2026/` | Panel. Admite `?t=p:28` o `?t=c:09` (territorio) y anclas de sección (`#sec-mapa`…) |
| `…/api/data` | Datos en directo (estatal, comunidades, provincias, último escaño) |
| `…/api/prev` | Resultados de 2023 |
| `…/api/history` | Resumen de cada envío recibido |
| `…/api/municipalities/{prov}` | Municipios (y distritos) de una provincia, 2026 y 2023 |
| `…/api/mesas/{prov}` | Municipios con mesas publicadas en el fichero de mesas de la provincia |
| `…/api/mesas/{prov}/secciones` | Todas las secciones de la provincia con sus indicadores del INE (correlaciones) |
| `…/api/mesas/{prov}/{municipio INE}` | Secciones censales y mesas de un municipio, con indicadores del INE y, en las capitales, distrito y barrio |
| `/elecciones/generales-2026/analisis/` | Página «Análisis»: voto por renta, edad y hogares, tipo de barrio y tamaño de municipio, comparado con 2023. Admite `#ambito=ccaa-08&ver=VOX` |
| `…/api/analisis?ambito=` | Agregados públicos de esa página: `es`, `ccaa-XX` o `prov-XX` |
| `/healthz` | Comprobación de vida (`{"ok": true}`) |
| `/interno/` | Zona interna con usuario y contraseña (ver «Zona interna») |
| `/interno/mesas/` | Resultados por mesa del Congreso 2016-2023 y su revisión técnica |
| `/interno/espacial/` | Malla común de secciones y equivalencias entre años (ver «Modelo espacial») |

### Avances de 2023

La API no ofrece los avances de la convocatoria anterior. Se cargan del fichero estático
`elecciones/data/avances_prev.json` (ahora con el total nacional y las comunidades). Para añadir
provincias, municipios o distritos: `python tools/import_avances_prev.py fichero.csv`
(formato en la cabecera del script). Donde hay dato, el panel compara hora a hora; donde no,
estima el diferencial a partir de la participación final de 2023.

### Datos del INE

La web no consulta al INE en tiempo real: los indicadores por sección censal salen de ficheros
estáticos (`elecciones/data/ine/{prov}.json`) que se regeneran una vez al año, cuando el INE publica
el Atlas de Distribución de Renta de los Hogares (no necesita credenciales):

```bash
python tools/build_ine_data.py elecciones/data/ine
```

Para consultas propias, el repositorio registra el [servidor MCP oficial del INE](https://github.com/es-ine/mcp)
en `.mcp.json`, fijado a una versión concreta. Claude Code (y otros clientes MCP que lean ese fichero)
lo arrancan con `uvx`, sin instalar nada más; da acceso a las 110 operaciones del INE con tablas
publicadas (padrón, EPA, renta, censo electoral…). Detalles en `docs/ine-mcp.md`.

### Resultados de 2023 por mesa

Infoelectoral no publica una API: el ZIP oficial de mesas del Congreso de julio de 2023
(`02202307_MESA.zip`) está en `elecciones/data/raw/` y se convierte en un JSON por provincia con
`python tools/import_mesas_2023.py elecciones/data/raw/02202307_MESA.zip elecciones/data/mesas2023`
(lector en `elecciones/infoelectoral.py`, según el FICHEROS.doc oficial). El panel de secciones compara
2026 con 2023 solo en las secciones comparables: mismo código y censo entre un −15 % y un +20 %.
Los indicadores del INE de 2022 (`elecciones/data/ine/2022/`) acompañan a 2023.

### Mesas atípicas (escrutinio general)

`python tools/informe/mesas_atipicas.py carpeta_mesas_2026 espana.json totales.json salida.json salida.xlsx`
revisa todas las mesas del recuento provisional: aritmética del acta, votos anotados en la fila de otra
candidatura (intercambios y ceros sospechosos), mesas muy distintas de las demás de su sección, nulos y
blancos anómalos, cambios frente a 2023 y avances incoherentes. Descarta las diferencias que ya existían en
2023, señala la mesa probablemente errónea y estima el efecto de corregir cada caso en los últimos escaños.
Ninguno de sus avisos prueba una irregularidad.

### Transferencias de voto y secciones prioritarias

- `tools/informe/transferencias.py`: inferencia ecológica 2023 → 2026 (lphom: programación lineal por
  provincia y ajuste proporcional por sección) sobre las secciones comparables. Necesita `scipy`.
- `tools/informe/secciones_prioritarias.py`: votos potenciales del PP en cada sección (votantes perdidos
  según las transferencias, brecha con el perfil y abstención afín), puntuación, prioridad A/B/C y acción
  recomendada. Genera un JSON y un Excel.
- **Informe postelectoral completo** (`tools/informe/informe_secciones.js` sin opciones `--solo-…`): portada con
  foto, página de créditos, índice en dos páginas, resumen ejecutivo, capítulos 1 a 16 con apertura fotográfica
  (el 16 son diez acciones para 2027) y metodología. `--fotos carpeta` indica dónde están `portada.jpg`,
  `resumen.jpg`, `c1.jpg`…`c16.jpg` y `meta.json`; `tools/informe/fotos_informe.py carpeta` descarga las de
  apertura del álbum público del PP en Flickr (la de portada se añade a mano, recortada a A4 vertical).
  `--portada-opacidad 0.75` fija la opacidad de la foto de portada. En la misma carpeta, `logo_pp_blanco.png`
  (símbolo del PP en blanco sobre transparente) y `montserrat-700.woff2` (tipografía libre OFL, paquete
  `@fontsource/montserrat`) componen el logotipo «Secretaría General» de la portada. Las fotos y el logotipo no se
  guardan en el repositorio.
- `tools/informe/secciones_prioritarias.py` admite un séptimo argumento, `atipicas.json`: las secciones con una
  mesa a revisar quedan fuera de la lista. Donde VOX no tuvo votos en 2023 (Santa Cruz de Tenerife) el voto
  PP → VOX pesa un 15 %, y en Ceuta y Melilla no se usan las transferencias.
- `tools/informe/escenarios_escanos.py`: «Del barrio al escaño». Reparte los escaños (D'Hondt con
  barrera del 3 %) a partir de las candidaturas sumadas por sección —reproduce los 350 del recuento— y
  simula escenarios por bloques: recuperación de VOX, destino de SALF, trasvase PSOE → PP, vuelta a la
  participación de 2023 (quitando en cada sección a los votantes llegados de la abstención o nuevos,
  según su matriz de transferencias), lista única de la izquierda alternativa, defensa de secciones
  frágiles y trabajo de campo. Calcula el coste del siguiente escaño del PP por provincia, el margen de
  la mayoría de la derecha y curvas de rendimiento. Sin voto CERA. Genera un JSON y un Excel.

### Melilla, mesa a mesa

- `tools/informe/melilla_fuentes.py`: descarga una vez las fuentes de Melilla y las guarda en
  `elecciones/data/melilla/`: todas las tablas del ADRH del INE por sección y distrito (2022-2024: renta,
  fuentes de ingresos, umbrales de pobreza, Gini), los indicadores del Censo 2021 por sección (a partir
  del fichero oficial `C2021_Indicadores.csv`, que se pasa como argumento), los barrios y los servicios
  de OpenStreetMap (Overpass, con servidores alternativos, y Nominatim a una petición por segundo).
- `tools/informe/melilla.py`: compara las 87 mesas con julio de 2023 (candidaturas detalladas, incluida
  Coalición por Melilla), comprueba censos (frente a población y adultos españoles estimados) y
  participación por horas (voto tardío: lo contado tras el avance de las 18:00), correlaciona el cambio
  con los indicadores del INE y sitúa los servicios de OSM en cada sección por categorías. Genera un
  JSON y un Excel; el capítulo se maqueta con `informe_secciones.js --melilla … [--solo-melilla]`.
  Con `--solo-melilla` sale el informe suelto de Melilla: portada a media página (foto `melilla.jpg` de la carpeta
  de fotos) y una página final con las acciones para la revisión de actas.
- **Versión ejecutiva**: `informe_secciones.js … --ejecutivo` (con todos los datos del informe completo) genera una
  portada a media página y seis páginas de conclusiones, con la página del informe completo de cada capítulo.

### Tipología de barrios

`tools/informe/analisis_secciones.py` asigna a cada sección uno de nueve tipos con los indicadores del INE
de 2024 y la población del municipio (padrón 2025). En municipios de menos de 10.000 habitantes: rural
envejecido (edad media ≥ 48) o rural y pueblos. En el resto, por este orden: barrio de inmigración (menos
del 78 % de españoles y renta hasta el decil 7), urbano muy acomodado (decil 10), urbano acomodado
(decil 9), barrio joven y familiar (≥ 21 % de menores, edad media < 41 y decil ≥ 4), urbano medio-alto
(deciles 7-8), urbano medio (4-6) y periferia popular (1-3). Los deciles de renta por persona son
nacionales y ponderados por censo, salvo en la provincia de Madrid, que usa los suyos: su renta urbana es
la más desigual de las provincias grandes (p90/p10 2,47 frente a 2,01 en España), y con deciles
provinciales el tipo explica mejor su voto (R² del PP 0,54 → 0,69). Cada sección lleva también su decil
provincial (`decp`) y, si está en la frontera entre dos tipos, el alternativo (`typ2`): el que tendría con
una renta un 3 % mayor o menor, ±1,5 puntos de población española o ±1 año de edad media o punto de menores.
El tipo describe el perfil; para estimar el voto se usa el modelo continuo del PP esperado (`pred`, `res`).

### Datos del análisis en la web (fase 0)

La cadena del informe se ejecuta de una vez con `tools/informe/pipeline.py`, que reparte el resultado
en dos destinos y **no escribe nada si alguna comprobación falla**:

```
python tools/informe/pipeline.py --entrada DIR [--trabajo DIR] [--interno DIR] [--desde paso] [--rehacer]
```

`DIR` contiene `mesas26/getEscrutinio_XX.csv` y `getAvances_XX.csv` (52 provincias), `espana.json`,
`poblacion2025.json` y `tot26.json` (totales del envío). Pasos: `secciones`, `analisis`, `atipicas`,
`transferencias`, `prioritarias`, `escenarios`, `melilla`; cada uno se repite solo si sus entradas han
cambiado. Necesita numpy y scipy. No descarga nada ni usa las credenciales de la API.

- **Público** — `elecciones/data/analisis/` (en el repositorio): `nacional.json` (renta, edad, origen,
  tipos de sección, urbano/rural, perfil del votante del PP), `territorios.json` (comunidades, provincias y
  capitales), `transferencias.json` (matrices agregadas, no por sección), `escenarios.json` (reparto base y
  escenarios generales) y `secciones/XX.json` (cada sección: censo, votos 2026 y, si es comparable, 2023,
  ganador, decil de renta nacional y provincial, tipo y tipo alternativo si está en la frontera, tamaño de
  municipio, voto del PP esperado por perfil y residuo, quintil nacional de edad media, mayores de 65,
  menores, hogares unipersonales, tamaño del hogar y % de españoles, y casilla de la matriz renta × edad).
  Se leen con `elecciones/analisis.py`.
- **Interno** — `INTERNAL_DATA_DIR` (por defecto `.interno/`, fuera de git porque el repositorio es público):
  estrategia del PP (bisagra, frágiles, competencia con VOX, bastiones), secciones prioritarias A/B, mesas a
  revisar, escenarios de campaña y coste por escaño, y Melilla. Solo los sirve la zona interna.

`manifest.json` guarda la fecha, el envío, el commit, la suma SHA-256 de cada fichero, las **cifras de
control** del informe (134 escaños del PP, 186 de la derecha, 95,6 % de retención, 34.785 secciones
comparables…) y la **conciliación** de cada diferencia entre recuentos:

| Diferencia | Explicación |
|---|---|
| 61.033 mesas en el envío, 61.031 analizadas | 2 mesas sin escrutar (1.169 electores) quedan fuera; la web en directo las muestra con cero votos |
| 34.786 secciones con 2023, 34.785 comparables | Una sección sin votos válidos en uno de los años sale de las comparaciones |
| 36.760 secciones, 36.391 con decil y tipo | 369 sin renta del INE (secciones nuevas o sin dato) |
| 3.303 bisagra en el análisis del PP, 3.553 en la lista priorizada | El análisis agrupa a los nacionalistas; la lista trata cada partido por separado. 25 bisagra no tienen tipo (sin renta) |
| 4.026 frágiles en el análisis, 3.972 en la lista (escenario «defensa») | Misma diferencia de agrupación |
| Votos de PODEMOS: +220 en el total nacional del envío | El total nacional suma a PODEMOS los 220 votos de PAZ, CASA Y TRABAJO en Ceuta; se compara con la suma de las 52 circunscripciones |

Las pruebas (`elecciones/tests_analisis.py`) recalculan desde los ficheros las cifras del informe,
comprueban que todo suma (secciones = provincias = nación, votos = votantes − nulos, 350 escaños, filas de
transferencias al 100 %), que la comparabilidad y la renta del INE coinciden con las que usa la web y que no
hay ningún bloque interno en lo público. Las de los datos internos se saltan si el servidor no los tiene.

### Página «Análisis» (fase 2)

`/elecciones/generales-2026/analisis/` explica cómo se reparte el voto según el perfil de las secciones:
resumen, voto y reparto de votos por decil de renta, matriz renta × edad, quintiles de edad, hogares y
nacionalidad, tipos de barrio (con secciones en la frontera y PP esperado frente a real), urbano y rural, y
desglose por comunidades, provincias o municipios. Se filtra por comunidad o provincia y por partido (o
participación); las barras son 2026 y la marca blanca, 2023 en las secciones comparables.

`elecciones/agregados.py` suma las filas públicas de `secciones/XX.json`: cada provincia se acumula una vez
y se guarda solo el resultado, y las comunidades y España se obtienen sumando provincias. Los cortes son
siempre los nacionales (en Madrid se añaden los deciles provinciales), así que España cuadra exactamente con
`nacional.json`; las pruebas lo comprueban. Las categorías con menos de 20 secciones se muestran atenuadas.
No usa ningún dato interno.

### Zona interna

`/interno/` exige usuario y contraseña. Los usuarios se definen en `INTERNAL_USERS` con la contraseña ya
cifrada; cada entrada se genera con `python manage.py clave_interna <usuario>` (pide la contraseña por
teclado, mínimo 12 caracteres). En un fichero `.env`, pon el valor entre comillas simples por los `$`. Sin consola, `/interno/clave/` genera la
misma entrada en el navegador (PBKDF2-SHA256 con WebCrypto; la contraseña no se envía al servidor).
Los datos internos se suben, con sesión iniciada, en `/interno/datos/`: un ZIP o los JSON sueltos, solo con los
nombres conocidos y JSON válido, escritos de forma atómica en `INTERNAL_DATA_DIR` (en Railway, el volumen).
La sesión va en una cookie firmada, `HttpOnly`, `Secure` y `SameSite=Lax`, y caduca a las 8 horas
(`INTERNAL_SESSION_HOURS`). Tras 5 fallos desde una IP, o 10 contra un mismo usuario, la entrada se bloquea
15 minutos. Todas las respuestas llevan `Cache-Control: private, no-store` y `X-Robots-Tag: noindex`.
La portada interna muestra las cifras de control, las comprobaciones de la última exportación y qué
ficheros internos hay en el servidor; `/interno/api/{nombre}` devuelve cada fichero interno en JSON.

### Modelo espacial · día 1: malla común de secciones

Para comparar elecciones desde 2001 hace falta una sola malla territorial. `tools/espacial/` toma el
seccionado del INE de cada año (cartografía de secciones censales, `www.ine.es/prodyser/cartografia`,
2001 y 2003–2026), lo pasa a ETRS89-LAEA (EPSG:3035, de áreas iguales) y reparte cada sección de cada
año entre las secciones del seccionado de 2026 (la malla) según la superficie que comparten.

```bash
pip install -r tools/espacial/requirements.txt   # aparte de la web: pyshp, shapely, pyproj, pyarrow, duckdb
python tools/espacial/pipeline.py                # descarga, normaliza, equivalencias, validación, serie e INE
```

* `fuentes.json` es el catálogo (URL, organismo, licencia y atribución de cada fuente). `descargar.py`
  guarda los ficheros en `.espacial/bruto/` (fuera de git; `ESPACIAL_DATA_DIR` lo cambia) con su SHA-256
  en `registro_descargas.json`. El servidor del INE no envía el certificado intermedio de la FNMT: va en
  `tools/espacial/certs/` y se verifica contra la raíz del sistema; nunca se desactiva la verificación TLS.
* `geometrias.py` normaliza cada año: código de sección, geometrías reparadas, códigos repetidos
  fusionados y, en 2003, la provincia que falta en 620 secciones (611 de Navarra) se deduce por
  solapamiento. Las cartografías de 2001–2010 vienen en ED50: se transforman con la rejilla NTv2 del IGN
  (`es_ign_SPED2ETV2`, error de unos 0,2 m) en lugar de la transformación por defecto de PROJ (~9 m).
* `equivalencias.py` escribe `elecciones/data/espacial/equivalencias/AAAA.parquet` (origen, destino,
  peso, cobertura, clase y marcas). El reparto se hace dentro del mismo municipio cuando este sigue
  existiendo, así que los totales municipales se conservan; se descartan astillas de digitalización.
  Clases: idéntica, retocada, recodificada, fusionada, dividida y redibujada.
* `validar.py` comprueba que los pesos suman 1, que el censo de julio de 2023 llevado a la malla
  conserva el de cada municipio, cuántas secciones del 29N tienen contorno, el contraste con las
  secciones comparables de la web y tres provincias de control (Madrid, Soria y Murcia). Escribe
  `resumen.json` y `estabilidad.json` (año desde el que cada sección conserva código y límites).
  `/interno/espacial/` lo muestra.

El reparto por superficie supone población uniforme dentro de cada sección: es una primera
aproximación hasta añadir los edificios del Catastro. Las secciones creadas después del seccionado de
2026 no tienen contorno hasta que el INE publique el de 2027.

### Modelo espacial · día 2: serie del Congreso en la malla

`tools/espacial/serie.py` (último paso de `pipeline.py`) lleva las cinco elecciones de
`elecciones/data/historico/` (2016, abril y noviembre de 2019, 2023 y 2026) a las 36.669 secciones de la
malla de 2026: cada elección usa la cartografía del INE con la que mejor casan sus códigos y se reparte
con las equivalencias del día 1. Escribe `elecciones/data/espacial/serie_congreso.parquet` (una fila por
sección y elección: censo, votantes, nulos, blancos, bloques PP, PSOE, VOX, CS, IZQ, NAC, SALF y OTROS,
y `exacta`, la parte del censo que llega sin reparto por superficie) y `serie_congreso.json` con las
comprobaciones: cada total se conserva voto a voto y el censo que queda fuera de la malla es inferior al
0,5 % (en 2026, las 124 secciones creadas después del seccionado). 2026 es el escrutinio provisional
(`tools/mesas/importar_2026.py`); ninguna elección incluye el CERA.

### Modelo espacial · día 3: indicadores del INE en la malla

`tools/espacial/ine.py` lleva el Atlas de Distribución de Renta de los Hogares (ADRH, operación 353 del
INE, todos los años publicados desde 2015) a la malla de 2026:

```bash
python tools/espacial/ine.py descargar   # API JSON del INE; reanudable (una caché por tabla en .espacial/ine/tablas/)
python tools/espacial/ine.py proyectar
```

Se usan las tablas provinciales; la tabla nacional, que la API rechaza por volumen, repite sus datos y se omite. Cada año usa la
cartografía con la que mejor casan sus códigos; población y hogares se reparten como los votos, las medias
por persona (renta, edad media, % menores de 18, % de 65 y más, % española) se ponderan por población y las
de hogar (renta por hogar, % unipersonales) por hogares. Hasta 2019 el ADRH no incluye unos 1.400 municipios pequeños (menos del 1 % de la
población), que quedan sin datos esos años; si solo hay dato municipal de un municipio de una sección, se
asigna a esa sección. La mediana por unidad de consumo no se puede
agregar: se da la media ponderada de medianas, marcada como aproximada. Salida:
`elecciones/data/espacial/ine_malla.parquet` (una fila por sección y año, con `cobertura_renta`, la parte de
la población de destino que aporta dato de renta) e `ine_malla.json` con las comprobaciones: población
conservada, menos del 0,5 % fuera de la malla y medias nacionales iguales antes y después del reparto.

### Modelo espacial · día 4: edificios del Catastro

Los servidores del Catastro no responden desde el entorno en la nube, así que los edificios se descargan en
un ordenador propio con `tools/espacial/catastro_edificios.py` (solo biblioteca estándar de Python, sin
instalar nada; reanudable; una descarga a la vez con pausa entre peticiones):

```bash
python3 tools/espacial/catastro_edificios.py --prueba
python3 tools/espacial/catastro_edificios.py
```

Deja un `catastro_edificios_PP.csv.gz` por provincia (un punto por edificio: huella, viviendas, inmuebles,
uso, estado, año de construcción y superficie construida) que se copian a `.espacial/catastro/`. Navarra
y el País Vasco tienen catastro foral: `tools/espacial/catastro_foral.py` descarga sus edificios INSPIRE
(GeoAraba, b5m de Gipuzkoa, Riqueza Territorial de Navarra y Diputación de Bizkaia) con la misma salida y una
columna más, las plantas; estos servidores sí responden desde la nube. Uso previsto: las secciones que coinciden entre años
conservan su dato propio sin cambios; los edificios solo sustituyen el reparto por superficie en las
divididas, fusionadas o redibujadas, y además añaden variables nuevas a cada sección de la malla
(viviendas, antigüedad de la edificación, peso del uso residencial).

`tools/espacial/edificios.py` (`preparar`, `variables`, `pesos`, `validar` o `todo`) procesa los ficheros
que haya en `.espacial/catastro/`. Lleva los edificios a la proyección de la malla, normaliza el uso y
estima las viviendas de los residenciales que no las traen (huella × plantas entre los m² por vivienda de
su provincia; marcadas como estimadas). Escribe:

* `elecciones/data/espacial/catastro_malla.parquet`: variables nuevas por sección (edificios, viviendas,
  año medio de las viviendas, % anteriores a 1980 y desde 2000, plantas medias y peso residencial de la
  huella).
* `pesos_viviendas/AAAA.parquet`: para las secciones de origen que se reparten entre varias de la malla,
  el peso por superficie y el peso por viviendas construidas hasta ese año.
* `catastro.json`: la validación y el contraste. En cada división limpia se compara el reparto previsto con
  la población que el INE publica para las secciones hijas, sin reparto. Con toda España (12,5 millones de
  edificios del Catastro de la DGC más los cuatro forales, 25,8 millones de viviendas), en 19.659 divisiones
  el error baja del 26,4 % (superficie) al 10,5 % (viviendas), y del 24,7 % al 5,8 % cuando la referencia
  está a dos años o menos. Contraste con el último censo de viviendas por provincia de la API del INE (Censo
  2011, tabla 3457): cociente 1,024 en total y entre 0,93 y 1,14 por provincia.

`edificios.py` añade un paso `contraste` y la función `pesos_elegidos(año)`: si la validación elige
viviendas, `serie.py` (día 2) e `ine.py` (día 3) usan esos pesos solo en las secciones que se reparten
entre varias de la malla; las que coinciden conservan su dato propio sin ningún cambio.

### Serie histórica del Congreso por mesa (2016-2023)

Los ZIP oficiales de resultados por mesa de Infoelectoral (`02201606_MESA.zip`, `02201904_MESA.zip`,
`02201911_MESA.zip` y `02202307_MESA.zip`, en `elecciones/data/raw/`) se revisan y se cargan con:

```bash
python tools/mesas/importar_historico.py elecciones/data/raw/02201911_MESA.zip [...]
```

`tools/mesas/validar_infoelectoral.py` comprueba la estructura de los ficheros (control, fecha, longitudes,
claves duplicadas, códigos de candidatura), la aritmética de cada mesa, el cuadre mesas → municipio →
provincia (con el CERA) → total nacional, voto a voto por candidatura, y que D'Hondt con la barrera del 3 %
reproduce los 350 escaños. Si falla algo grave, no se carga (salvo `--forzar`). La salida,
`elecciones/data/historico/congreso_AAAAMM.json`, tiene una fila por sección con censo, votantes, nulos,
blancos, mesas, mesas sin escrutar, votos por grupo (`parties.HIST_GROUPS`, por cabecera nacional: Unidas
Podemos con sus confluencias, Más País con Compromís, Navarra Suma…) y votos por candidatura; el CERA va
aparte. `/interno/mesas/` muestra la revisión de cada elección.

Avisos que no impiden la carga: mesas del mismo municipio con resultados idénticos (más de 50 votantes;
posible acta cargada dos veces: entre 10 y 43 grupos por elección, puntos de control y no pruebas de error)
y, en julio de 2023, Toledo y Cantabria, donde el total provincial de Interior no es la suma de sus mesas
(Toledo: +175 votos a candidaturas en las mesas, con 221 menos para el Frente Obrero y 280 más para el PP;
Cantabria: +4 blancos y +12 nulos). Ninguna mesa ni pareja de mesas explica esas diferencias, que apuntan a
correcciones del escrutinio general que no se trasladaron al fichero por mesa; se carga con `--forzar`.

### Municipales y europeas por mesa (y autonómicas)

El mismo importador admite los ZIP de Infoelectoral de municipales (tipo 04) y Parlamento Europeo
(tipo 07); el tipo sale del nombre de los ficheros. Se dejan en `elecciones/data/raw/`
(p. ej. `04202305_MESA.zip`, `07202406_MESA.zip`) y se cargan igual:

```bash
python tools/mesas/importar_historico.py elecciones/data/raw/07202406_MESA.zip elecciones/data/raw/04202305_MESA.zip
```

Las comprobaciones de estructura, aritmética y cuadre son las mismas; cambian los escaños. En europeas,
D'Hondt sin barrera sobre el total nacional (circunscripción única). En municipales, los concejales del
fichero 06 por municipio, con D'Hondt y barrera del 5 % donde se reparten 7 o más. Esta comprobación es un
aviso, no un fallo grave: en los municipios de 3 y 5 concejales hay listas abiertas, y los empates se
resuelven por sorteo. Las salidas son `europeas_AAAAMM.json` y `municipales_AAAAMM.json`; las de
municipales llevan además `concejales` por municipio. En `revision.json` sus claves son
`europeas_AAAAMM` y `municipales_AAAAMM`, y el Congreso conserva `AAAAMM`. `elecciones/tests_tipos_mesa.py`
lo prueba con ZIP sintéticos. Las posiciones de los escaños (07, 08 y 06) hay que confirmarlas con el
primer fichero real de cada tipo.

Las autonómicas no se publican en Infoelectoral: cada comunidad difunde sus propios ficheros. Se añadirán con
un adaptador por comunidad que produzca el mismo formato por sección, a medida que lleguen.

### Distritos y barrios

Los distritos censales del INE solo tienen número. Para las 52 capitales de provincia, el nombre del
distrito y del barrio de cada sección sale de OpenStreetMap (© colaboradores de OpenStreetMap, ODbL)
con `tools/build_barrios.py`, que consulta Nominatim respetando su política de uso (una petición por
segundo, unas 4.000 en total; se ejecuta una vez y guarda `elecciones/data/barrios/{municipio}.json`).
Donde OSM tiene el límite del barrio la asignación es exacta; donde solo tiene el nombre, aproximada.
Se descartan los niveles poco fiables (menos de 4 nombres, menos del 60 % de las secciones o
más de 25 «distritos»): quedan barrios en 36 capitales y distritos en 15.

No implementado: Senado. Desarrollos pendientes: `docs/pendientes.md`.
