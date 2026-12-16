# Desarrollos pendientes

Inventario técnico de lo que falta en la web y en el repositorio, ordenado por prioridad. Lo hecho está
descrito en el README.

## 1. Resultados por mesa de otras elecciones

| Elección | Estado | Qué hace falta |
|---|---|---|
| Congreso 2016-2023 | Cargado y revisado | — |
| Parlamento Europeo (Infoelectoral, tipo 07) | Importador preparado y probado con ZIP sintéticos | Los ZIP `07AAAAMM_MESA.zip` (2014, 2019, 2024) en `elecciones/data/raw/` |
| Municipales (Infoelectoral, tipo 04) | Importador preparado y probado con ZIP sintéticos | Los ZIP `04AAAAMM_MESA.zip` (2015, 2019, 2023) en `elecciones/data/raw/` |
| Autonómicas | Sin empezar | Un adaptador por comunidad, cuando llegue su fichero; no están en Infoelectoral |

Con el primer ZIP real de europeas y de municipales:

- Confirmar las posiciones de los escaños: 07 `[149:155]`, 08 `[28:33]` y concejales del 06 `[30:33]`.
- Revisar los avisos de D'Hondt municipal (empates por sorteo).
- Decidir si entran en la serie espacial: `tools/espacial/serie.py` solo lee `congreso_*.json`. Generalizarlo
  por tipo es poco trabajo, porque las equivalencias año → malla ya existen.

Para las autonómicas, cada adaptador debe escribir `autonomicas_{CCAA}_AAAAMM.json` con las mismas columnas
por sección que `importar_historico.py`. También debe pasar comprobaciones equivalentes: suma de mesas igual
al total oficial y escaños por circunscripción con la barrera de cada ley electoral (3 %, 5 %, o por
circunscripción o por comunidad, según la comunidad).

## 2. Web pública

- **Fase 1, hecha.** Mapa de secciones con los contornos de 2026 (faltan 124 secciones nuevas, frente a 272
  con los de 2025); tipo de barrio, PP esperado, desvío y margen del ganador como columnas y modos del mapa;
  avisos de comparabilidad (grupos sin votos en 2023 en la provincia, como VOX en Santa Cruz de Tenerife;
  secciones no comparables marcadas con †; secciones sin contorno).
- **Fase 2, hecha.** Página «Análisis» (`/elecciones/generales-2026/analisis/`) con renta, matriz renta × edad,
  edad y hogares, tipos de barrio, urbano/rural y desglose territorial, filtrable por comunidad, provincia y
  partido. Mejoras de la fase 1: color del tipo «muy acomodado» más legible, columnas secundarias de la tabla
  de secciones ocultas en móvil, informe PDF regenerado con la tipología nueva.
- **Fase 3.** Fichas territoriales, una página por capital.
- **Fase 4.** Matriz de transferencias con filtros y simulador de escaños.
- **Fase 6.**
  - Recalcular con el escrutinio definitivo y el CERA.
  - Usar 2019 como referencia donde 2023 no es comparable.
  - Dejar todo listo para repetirlo en mayo de 2027.

## 3. Zona interna

Ya hecho: el acceso con usuario, la página del modelo espacial y la de resultados por mesa (Congreso, y
municipales y europeas en cuanto se carguen).

Pendiente (fase 5):

- mapa y lista filtrables de las secciones prioritarias, con descarga;
- seguimiento de las acciones;
- descarga de los PDF.

## 4. Modelo espacial

- **Días 1 a 4: hechos.** Malla 2026, serie del Congreso, INE (ADRH) y Catastro. El pipeline los encadena.
- **Día 5.** Servicios públicos: centros educativos, sanitarios y transporte. Si alguna fuente está bloqueada
  desde la nube, se preparará un script para descargarla en local.
- **Día 6.** Modelo de voto por sección con las variables de los días 2 a 5.
- **Día 7.** Mapa de carencias de servicios y su relación con el voto.
- **Limitaciones conocidas.**
  - 124 secciones sin contorno hasta el seccionado de 2027.
  - El ADRH de 2015-2019 no publica unos 1.400 municipios pequeños.

## 5. Calidad de datos

- Julio de 2023: en Toledo y Cantabria, el total provincial de Interior no es la suma de sus mesas. Está
  documentado en el README y se carga con `--forzar`.
- Mesas con resultados idénticos dentro de un mismo municipio: son puntos de control, no pruebas de error.

## 6. Fuera del código (configuración y licencias)

- Railway:
  - volumen montado en `/data/interno`;
  - variables `INTERNAL_USERS`, `DJANGO_SECRET_KEY`, `ELECTORAL_API_USER` y `ELECTORAL_API_PASSWORD`.
  - Los valores de las variables nunca se guardan en el repositorio.
- Comprobar la licencia de las fotos de terceros antes de reutilizarlas, y conseguir el logotipo vectorial.
- No implementado: Senado.
