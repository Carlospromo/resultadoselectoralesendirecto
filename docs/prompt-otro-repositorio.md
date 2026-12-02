# Prompt para conectar otro repositorio a la API de prensa del 29N

Copia todo lo que hay debajo de la línea en la sesión del otro repositorio.

---

Quiero conectar este repositorio a la API de descargas para medios de las Elecciones Generales del 29N 2026 (Ministerio del Interior; plataforma de Indra) y cruzar sus datos con los que ya hay aquí. Hazlo igual que en el repositorio `Carlospromo/resultadoselectoralesendirecto`, que ya funciona contra esta API. Si tienes acceso a ese repositorio, lee primero `elecciones/api_client.py`, `elecciones/parties.py`, `elecciones/data_transform.py` y `tools/informe/` y reutiliza su lógica; si no, sigue esta especificación.

Antes de escribir código, revisa qué datos hay en este repositorio (formatos, claves territoriales, años) y propón cómo se van a cruzar con los electorales. Luego implementa por este orden: cliente de la API, parsers con pruebas, descarga y caché local, y el análisis.

## 1. Conexión

- Base: `https://prensa.29neleccionesgenerales.es`. Autenticación HTTP Basic.
- Credenciales SOLO por variables de entorno: `ELECTORAL_API_USER` y `ELECTORAL_API_PASSWORD` (yo las pondré; nunca en el código, en `.env.example` ni en commits).
- Cabecera `User-Agent` no vacía (lo exige el manual).
- Límite oficial: 3.000 peticiones por IP en 5 minutos. Pon un tope propio muy inferior (p. ej. 500 por ventana), un único reintento solo ante error de conexión, y ante 401/403 NO reintentes: para y avisa (riesgo de bloqueo del usuario).
- Los ficheros de 2023 y las candidaturas no cambian: descárgalos una vez y guárdalos en caché local (fuera del control de versiones).

## 2. Llamadas (código de elección 2 = Congreso; 2023 = `ANT/2/07-23`)

| Uso | Ruta |
|---|---|
| Último envío | `/descargas/csv/data/getEnvio/2` → un entero |
| Totales 2026 (estatal, CC. AA., provincias) | `/descargas/csv/data/getEscrutinioTotales/2/{envio}` |
| Municipios y distritos 2026 | `/descargas/csv/data/getEscrutinioMunicipios/2/{prov}/{envio}` |
| Avances totales 2026 | `/descargas/csv/data/getAvancesTotales/2/{envio}` |
| Avances municipios 2026 | `/descargas/csv/data/getAvancesMunicipios/2/{prov}/{envio}` |
| Mesas 2026 (tras la jornada) | `/mesas/getEscrutinio/2/{prov}.csv` |
| Candidaturas 2026 | `/descargas/csv/fijos/getCandidaturas/2` |
| Totales 2023 | `/descargas/csv/fijos/getEscrutinioTotales/ANT/2/07-23` |
| Municipios y distritos 2023 | `/descargas/csv/fijos/getEscrutinioMunicipios/ANT/2/{prov}/07-23` |
| Candidaturas 2023 | `/descargas/csv/fijos/getCandidaturas/ANT/2/07-23` |

`{prov}` con 2 dígitos. Usa siempre el mismo `{envio}` para totales y municipios. Los envíos anteriores siguen disponibles si se piden por número.

## 3. Formato

Texto UTF-8, una línea por registro (CRLF), campos separados por `;`, SIN cabecera, con un `;` final. Números con ceros a la izquierda. Porcentajes con 2 decimales implícitos: `06659` = 66,59 % (guárdalos como entero en centésimas o divide entre 100). Las posiciones de candidatura vacías llegan con código `0000`: descártalas. Índices de campo desde 0:

- **Totales**: 0 fecha `YYMMddHHmm` · 1 tipo `TO`/`CM`/`PR` · 2 comunidad · 3 provincia · 5 nombre · 6 mesas · 7 censo · 8 censo escrutado · 9 % escrutado · 10 votantes · 11 % votantes · 12 abstención · 13 % abst. · 14 blancos · 15 % · 16 nulos · 17 % · 18 escaños en juego · 19 cód. candidatura del último escaño · 20 cód. de la más próxima · 21 votos que le faltan · desde 22, bloques de 5: código, siglas, votos, % voto válido, electos.
- **Municipios**: 0 fecha · 1 comunidad · 2 provincia · 4 municipio (3 díg.) · 5 distrito (`99` = total del municipio; otro valor = distrito de Barcelona, Bilbao, Madrid, Málaga, Sevilla, Valencia o Zaragoza; no los sumes al municipio) · 6 nombre · 9 mesas · 10 censo · 11 censo escrutado · 12 % escrutado · 13 votantes · 14 % · 15 abstención · 16 % · 17 blancos · 18 % · 19 nulos · 20 % · desde 21, bloques de 4: código, siglas, votos, % voto válido.
- **Avances totales**: 0 fecha · 1 tipo · 2 comunidad · 3 provincia · 5 nombre · 6 mesas · 7 constituidas · 8 suspendidas · 9 censo · 10 censo constituidas · 11 censo suspendidas · desde 12, 2 bloques de 3 (14:00 y 18:00): mesas que lo comunican, su censo, % participación.
- **Avances municipios**: 0 fecha · 1 comunidad · 2 provincia · 4 municipio · 5 distrito · 6 nombre · 9 mesas · 10 constituidas · 11 suspendidas · 12 censo · 13 censo constituidas · 14 censo suspendidas · desde 15, 2 bloques de 3 como arriba.
- **Mesas**: 0 fecha · 1 comunidad · 2 provincia · 3 circunscripción · 4 municipio · 5 distrito · 6 sección (3 díg.) · 7 mesa · 8 nombre · 12 censo · 13 censo escrutado · 15 votantes · 19 blancos · 21 nulos · desde 23, bloques de 4: código, siglas, votos, %.
- **Candidaturas**: código · código de agrupación · siglas · denominación.

## 4. Reglas de uso de los datos (no te las saltes)

1. **Usa los totales y porcentajes oficiales**, no los recalcules; el % de candidatura es sobre voto válido (votantes − nulos).
2. **Censo**: los totales de 2023 (TO/CM/PR) incluyen a los residentes en el extranjero (CERA); los datos de 2026 de la jornada y TODOS los municipios, distritos y mesas son solo residentes en España (CER). Para comparar 2026 con 2023 por provincia o superior, usa el 2023 de residentes = suma de sus municipios con distrito `99` (España 2023 CER: 35.141.198 electores, 70,41 % de participación).
3. **Emparejar candidaturas entre años** por agrupación, no por código (los códigos cambian entre convocatorias): cada candidatura → la siglas de su cabecera de agrupación (fichero de candidaturas) → normaliza (mayúsculas, sin tildes ni puntos) → familia. Familias ya decididas: PSC y PSdeG-PSOE = PSOE; FA y sus marcas (Comuns, CHA-IU-MS-Frente Amplio…) = SUMAR 2023; JxCAT/JUNTS; B.N.G. = BNG; UPN-PP = UPN; PODEMOS va aparte.
4. **Secciones censales**: suma las mesas por `prov+municipio+distrito+sección`; esa clave de 10 dígitos es el `CUSEC` del INE. Contornos en la cartografía de secciones del INE (`https://www.ine.es/prodyser/cartografia/seccionado_2025.zip`, ETRS89 UTM 30N → WGS84). Puede haber secciones nuevas sin contorno: inclúyelas en tablas y márcalas. No hay resultados por mesa de 2023.
5. **Comprobaciones obligatorias**: la suma de distritos debe dar el total del municipio y la suma de secciones el total de cada distrito; si no cuadra, para y dímelo.
6. Los datos de 2026 son el recuento provisional: indica siempre el número de envío y su hora.

## 5. Entregables

- Módulo cliente con los parsers y pruebas que usen líneas sintéticas con este formato (sin llamar a la API en los tests).
- Script de descarga a caché local y documentación de cómo ejecutarlo.
- El análisis cruzando los datos electorales con los de este repositorio, con la clave territorial correcta (código INE de municipio de 5 dígitos = provincia + municipio; sección = CUSEC).
- Informes en PDF solo si te los pido; si los haces, A4, maquetados y con la fuente y el envío en cada página.
