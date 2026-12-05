"""Normaliza la cartografía de secciones censales del INE de cada año y la valida.

    python tools/espacial/geometrias.py [--datos DIR] [--anio 2025 ...]

Para cada DIR/bruto/seccionado_AAAA.zip:
* extrae los shapefiles (península y Baleares, Canarias y, según el año, otros ficheros sueltos);
* identifica el código de sección (CUSEC, 10 cifras) con los nombres de campo de cada época;
* reproyecta a ETRS89-LAEA (EPSG:3035), una proyección de áreas iguales válida para la
  península y Canarias, de modo que las superficies son comparables entre años;
* repara geometrías no válidas (shapely.make_valid) y une las partes con el mismo código.

Salida: DIR/geom/AAAA.parquet (cusec, cumun, cpro, area_m2, partes, reparada, geometría WKB en EPSG:3035)
y DIR/geom/AAAA.json con las comprobaciones del año.
"""

import argparse
import glob
import json
import os
import re
import shutil
import sys
import zipfile

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import shapefile
import shapely
from pyproj import CRS, Transformer
from shapely.geometry import shape

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from descargar import datos_dir  # noqa: E402

DESTINO = CRS.from_epsg(3035)


def preparar_proj(d):
    """Usa la rejilla oficial del IGN (ED50→ETRS89) si está descargada en DIR/bruto."""
    import pyproj
    if os.path.exists(os.path.join(d, "bruto", "rejilla_ed50_etrs89.tif")):
        gd = os.path.join(d, "proj")
        os.makedirs(gd, exist_ok=True)
        dst = os.path.join(gd, "es_ign_SPED2ETV2.tif")
        if not os.path.exists(dst):
            shutil.copy(os.path.join(d, "bruto", "rejilla_ed50_etrs89.tif"), dst)
        pyproj.datadir.append_data_dir(gd)
CODE_RE = re.compile(r"^(0[1-9]|[1-4][0-9]|5[0-2])\d{8}$")


def extraer(zpath, dst):
    if os.path.isdir(dst):
        shutil.rmtree(dst)
    os.makedirs(dst)
    with zipfile.ZipFile(zpath) as z:
        for i in z.infolist():
            name = i.filename
            try:
                name = name.encode("cp437").decode("utf-8")
            except (UnicodeEncodeError, UnicodeDecodeError):
                pass
            low = name.lower()
            if i.is_dir() or not low.endswith((".shp", ".shx", ".dbf", ".prj", ".cpg")):
                continue
            # rutas planas y seguras: nunca fuera de dst
            out = os.path.join(dst, re.sub(r"[^\w.-]", "_", name.replace("/", "__")))
            with z.open(i) as src, open(out, "wb") as f:
                shutil.copyfileobj(src, f)
    return sorted(glob.glob(os.path.join(dst, "*.shp")) + glob.glob(os.path.join(dst, "*.SHP")))


def codigo(rec, fields):
    f = {k.upper(): k for k in fields}
    get = lambda k: str(rec[f[k]]).strip() if k in f and rec[f[k]] is not None else ""  # noqa: E731
    for k in ("CUSEC", "CODIGO", "COD_SEC", "CODSEC"):
        v = get(k)
        if len(v) == 10 and v.isdigit():
            return v
    if "CPRO" in f and "CMUN" in f:
        return get("CPRO").zfill(2) + get("CMUN").zfill(3) + get("CDIS").zfill(2) + get("CSEC").zfill(3)
    if "PROVMUN" in f:
        return get("PROVMUN").zfill(5) + get("DISTRITO").zfill(2) + get("SECCION").zfill(3)
    return None


def leer(shp):
    enc = "latin1"
    cpg = os.path.splitext(shp)[0] + ".cpg"
    for c in (cpg, os.path.splitext(shp)[0] + ".CPG"):
        if os.path.exists(c):
            with open(c) as fh:
                enc = fh.read().strip() or enc
    prj = None
    for p in (os.path.splitext(shp)[0] + ".prj", os.path.splitext(shp)[0] + ".PRJ"):
        if os.path.exists(p):
            with open(p, encoding="latin1") as fh:
                prj = fh.read()
    src = CRS.from_wkt(prj) if prj else None
    codes, geoms, empty = [], [], 0
    with shapefile.Reader(shp, encoding=enc, encodingErrors="replace") as r:
        fields = [f[0] for f in r.fields[1:]]
        n = len(r)
        for sr in r.iterShapeRecords():
            if not sr.shape.points:
                empty += 1
                continue
            codes.append(codigo(sr.record.as_dict(), fields))
            geoms.append(shape(sr.shape.__geo_interface__))
    return {"fields": fields, "crs": src, "codes": codes, "geoms": np.array(geoms, dtype=object), "empty": empty, "n": n}


def reproyectar(geoms, src, referencia=None):
    """Reproyecta a EPSG:3035 con la transformación más precisa cuyo ámbito cubre los datos.

    pyproj no ordena por ámbito (la primera puede ser la de Francia) y una rejilla solo vale dentro de
    su zona: se elige la transformación por el centro del fichero. Si alguna geometría queda fuera de su
    ámbito (Melilla en los ficheros ED50 de la península: la rejilla del IGN dice cubrirla, pero no la
    incluye), se prueban todas las transformaciones posibles y se queda la que mejor coincide con
    ``referencia`` (la malla ya normalizada, o una función que la devuelve), o la más precisa si no hay referencia."""
    from pyproj.transformer import TransformerGroup
    tg = TransformerGroup(src, DESTINO, always_xy=True)
    lonlat = Transformer.from_crs(src, CRS.from_epsg(4326), always_xy=True)

    def elegir(lon, lat):
        def cubre(t):
            a = t.area_of_use
            return a is not None and a.west <= lon <= a.east and a.south <= lat <= a.north
        cand = [t for t in tg.transformers if cubre(t)] or list(tg.transformers)
        return min(cand, key=lambda t: t.accuracy if t.accuracy >= 0 else 99)

    def aplicar(t, gs):
        return shapely.transform(gs, lambda xy: np.column_stack(t.transform(xy[:, 0], xy[:, 1])))

    def describir(t):
        return f"{t.description} · {t.area_of_use.name if t.area_of_use else ''} (precisión: {t.accuracy if t.accuracy >= 0 else 'n/d'} m)"

    b = shapely.total_bounds(geoms)
    lo0, la0 = lonlat.transform(b[0], b[1])
    lo1, la1 = lonlat.transform(b[2], b[3])
    t = elegir((lo0 + lo1) / 2, (la0 + la1) / 2)
    out = aplicar(t, geoms)
    descs = [describir(t)]
    malas = np.where(~shapely.is_valid_input(out) | shapely.is_empty(out) | ~np.isfinite(shapely.area(out)))[0]
    malas = [i for i in malas if not shapely.is_empty(geoms[i])]
    if malas:
        pend = np.array(malas)
        mejor = None
        if callable(referencia):
            referencia = referencia()
        for t2 in tg.transformers:
            r = aplicar(t2, geoms[pend])
            if not (shapely.is_valid_input(r) & ~shapely.is_empty(r) & np.isfinite(shapely.area(r))).all():
                continue
            if referencia is not None:
                u = shapely.union_all(shapely.make_valid(r))
                ref = referencia.intersection(u.envelope.buffer(2000))
                nota = u.intersection(ref).area / u.union(ref).area if ref.area else 0.0
            else:
                nota = -(t2.accuracy if t2.accuracy >= 0 else 99)
            if mejor is None or nota > mejor[0]:
                mejor = (nota, t2, r)
        if mejor:
            out[pend] = mejor[2]
            extra = f", coincidencia con la malla {mejor[0]:.3f}" if referencia is not None else ""
            descs.append(describir(mejor[1]) + f" · {len(pend)} geometrías fuera del ámbito de la principal{extra}")
    if not tg.best_available:
        descs[0] += " · AVISO: falta la rejilla oficial; se usa la mejor alternativa"
    return out, descs


_REF = {}


def referencia(d, anio):
    """Contorno de España en el año normalizado más reciente (para elegir transformación en los bordes)."""
    ys = sorted(int(f[:4]) for f in os.listdir(os.path.join(d, "geom")) if f.endswith(".parquet") and int(f[:4]) != anio) \
        if os.path.isdir(os.path.join(d, "geom")) else []
    if not ys:
        return None
    if ys[-1] not in _REF:
        _REF.clear()
        _REF[ys[-1]] = shapely.union_all(cargar(ys[-1], d)[2], grid_size=1)
    return _REF[ys[-1]]


def alinear(codes, geoms, d, anio):
    """Provincias desplazadas en bloque respecto a la malla (Melilla en 2001-2013 está ~63 m al sur-oeste
    aunque el fichero diga ETRS89). Si trasladar la provincia entera hace que coincida con la malla
    (Jaccard > 0,99 cuando antes era < 0,98, traslación entre 5 y 500 m), se traslada. Cambia ``geoms``."""
    ys = sorted(int(f[:4]) for f in os.listdir(os.path.join(d, "geom")) if f.endswith(".parquet") and int(f[:4]) != anio) \
        if os.path.isdir(os.path.join(d, "geom")) else []
    if not ys:
        return {}
    rc, _, rg, _ = cargar(ys[-1], d)
    out = {}
    provs = np.array([c[:2] if c else "" for c in codes])
    rprov = np.array([c[:2] for c in rc])
    for p in sorted(set(provs) - {""}):
        m = provs == p
        if not (rprov == p).any() or m.sum() > 2000:      # basta con las provincias pequeñas (Ceuta, Melilla…)
            continue
        u = shapely.union_all(shapely.make_valid(geoms[m]), grid_size=0.1)
        ref = shapely.union_all(rg[rprov == p], grid_size=0.1)
        jac = u.intersection(ref).area / u.union(ref).area
        if jac >= 0.98:
            continue
        dx, dy = ref.centroid.x - u.centroid.x, ref.centroid.y - u.centroid.y
        if not 5 <= (dx * dx + dy * dy) ** 0.5 <= 500:
            continue
        v = shapely.transform(u, lambda xy: xy + [dx, dy])
        jac2 = v.intersection(ref).area / v.union(ref).area
        if jac2 > 0.99:
            idx = np.where(m)[0]
            geoms[idx] = shapely.transform(geoms[idx], lambda xy: xy + [dx, dy])
            out[p] = {"dx_m": round(dx, 1), "dy_m": round(dy, 1), "jaccard_antes": round(jac, 4),
                      "jaccard_despues": round(jac2, 4), "referencia": ys[-1]}
    return out


def procesar(anio, d):
    z = os.path.join(d, "bruto", f"seccionado_{anio}.zip")
    tmp = os.path.join(d, "tmp", f"s{anio}")
    shps = extraer(z, tmp)
    rep = {"anio": anio, "ficheros": [], "transformaciones": []}
    allc, allg = [], []
    for shp in shps:
        x = leer(shp)
        if x["crs"] is None:
            raise RuntimeError(f"{shp}: sin .prj, no se puede saber la proyección")
        g, descs = reproyectar(x["geoms"], x["crs"], lambda: referencia(d, anio))
        rep["ficheros"].append({"fichero": os.path.basename(shp), "registros": x["n"], "vacios": x["empty"],
                                "crs": x["crs"].name, "campos": x["fields"]})
        for desc in descs:
            if desc not in rep["transformaciones"]:
                rep["transformaciones"].append(desc)
        allc += x["codes"]
        allg.append(g)
    geoms = np.concatenate(allg)
    codes = np.array(allc, dtype=object)
    rep["provincia_deducida"] = deducir_provincia(codes, geoms, d, anio)
    rep["provincias_trasladadas"] = alinear(codes, geoms, d, anio)
    malos = sorted({str(c) for c in codes if not c or not CODE_RE.match(c)})
    ok = np.array([bool(c) and bool(CODE_RE.match(c)) for c in codes])
    invalid = ~shapely.is_valid(geoms)
    rep["geometrias_no_validas"] = int(invalid.sum())
    geoms[invalid] = shapely.make_valid(geoms[invalid])
    # solo la parte poligonal (make_valid puede dejar líneas o puntos sueltos)
    geoms = np.array([g if g.geom_type in ("Polygon", "MultiPolygon") else
                      shapely.union_all([p for p in getattr(g, "geoms", []) if p.geom_type in ("Polygon", "MultiPolygon")])
                      for g in geoms], dtype=object)
    rep["codigos_no_validos"] = malos[:50]
    rep["n_codigos_no_validos"] = int((~ok).sum())
    codes, geoms, invalid = codes[ok], geoms[ok], invalid[ok]
    # mismo código en varios registros: se unen (suele ser una sección en varias piezas)
    order = np.argsort(codes, kind="stable")
    codes, geoms, invalid = codes[order], geoms[order], invalid[order]
    uniq, start, counts = np.unique(codes, return_index=True, return_counts=True)
    out_g, partes, rep_fix = [], [], []
    for u, s, c in zip(uniq, start, counts):
        out_g.append(geoms[s] if c == 1 else shapely.union_all(geoms[s:s + c]))
        partes.append(int(c))
        rep_fix.append(bool(invalid[s:s + c].any()))
    out_g = np.array(out_g, dtype=object)
    still = ~shapely.is_valid(out_g)
    if still.any():
        out_g[still] = shapely.make_valid(out_g[still])
    area = shapely.area(out_g)
    rep["registros"] = int(len(codes))
    rep["secciones"] = int(len(uniq))
    rep["codigos_repetidos"] = int((np.array(partes) > 1).sum())
    rep["vacias"] = int((area <= 0).sum())
    rep["no_validas_tras_reparar"] = int((~shapely.is_valid(out_g)).sum())
    rep["provincias"] = sorted({u[:2] for u in uniq})
    rep["area_prov_km2"] = {}
    for p in rep["provincias"]:
        m = np.array([u[:2] == p for u in uniq])
        rep["area_prov_km2"][p] = round(float(area[m].sum()) / 1e6, 3)
    rep["secciones_prov"] = {p: int(sum(1 for u in uniq if u[:2] == p)) for p in rep["provincias"]}
    tab = pa.table({"cusec": pa.array(uniq.tolist(), pa.string()), "cumun": pa.array([u[:5] for u in uniq], pa.string()),
                    "cpro": pa.array([u[:2] for u in uniq], pa.string()), "area_m2": pa.array(area, pa.float64()),
                    "partes": pa.array(partes, pa.int16()), "reparada": pa.array(rep_fix, pa.bool_()),
                    "geom": pa.array(shapely.to_wkb(out_g).tolist(), pa.binary())})
    os.makedirs(os.path.join(d, "geom"), exist_ok=True)
    pq.write_table(tab, os.path.join(d, "geom", f"{anio}.parquet"), compression="zstd")
    with open(os.path.join(d, "geom", f"{anio}.json"), "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=1)
    shutil.rmtree(tmp)
    return rep


def deducir_provincia(codes, geoms, d, anio):
    """Registros con el código de provincia vacío («00»): la provincia se deduce por superposición con
    la cartografía de 2001 (o el año ya normalizado más cercano). Cambia ``codes`` en el sitio."""
    sin = [i for i, c in enumerate(codes) if c and c[:2] == "00" and c[2:].strip("0")]
    if not sin:
        return {}
    ref = None
    for y in sorted((int(f[:4]) for f in os.listdir(os.path.join(d, "geom")) if f.endswith(".parquet") and f[:4] != str(anio)),
                    key=lambda y: abs(y - anio)):
        ref = y
        break
    if ref is None:
        return {"error": "no hay año de referencia para deducir la provincia", "n": len(sin)}
    rc, _, rg, _ = cargar(ref, d)
    provs = sorted({c[:2] for c in rc})
    pg = np.array([shapely.union_all(rg[[c[:2] == p for c in rc]]) for p in provs], dtype=object)
    tree = shapely.STRtree(pg)
    out = {}
    for i in sin:
        cand = tree.query(geoms[i], predicate="intersects")
        if not len(cand):
            continue
        a = shapely.area(shapely.intersection(geoms[i], pg[cand]))
        # entre las provincias que tocan, se prefiere aquella donde el código completo ya existía
        refset = set(rc)
        orden = [cand[k] for k in np.argsort(-a)]
        con = [k for k in orden if provs[k] + codes[i][2:] in refset]
        p = provs[(con or orden)[0]]
        codes[i] = p + codes[i][2:]
        out[p] = out.get(p, 0) + 1
    return {"referencia": ref, "por_provincia": out, "n": len(sin)}


def cargar(anio, d=None):
    """(cusec[], cumun[], geometrías[], área[]) de un año ya normalizado."""
    t = pq.read_table(os.path.join(datos_dir(d), "geom", f"{anio}.parquet"))
    return (np.array(t["cusec"].to_pylist(), dtype=object), np.array(t["cumun"].to_pylist(), dtype=object),
            shapely.from_wkb(np.array(t["geom"].to_pylist(), dtype=object)), t["area_m2"].to_numpy())


def anios_disponibles(d):
    return sorted(int(m.group(1)) for f in os.listdir(os.path.join(d, "bruto"))
                  if (m := re.match(r"seccionado_(\d{4})\.zip$", f)))


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--anio", type=int, action="append")
    a = ap.parse_args(argv)
    d = datos_dir(a.datos)
    preparar_proj(d)
    for y in a.anio or anios_disponibles(d):
        r = procesar(y, d)
        print(y, r["secciones"], "secciones ·", r["geometrias_no_validas"], "reparadas ·", r["codigos_repetidos"], "códigos repetidos ·",
              r["n_codigos_no_validos"], "códigos no válidos ·", len(r["provincias"]), "provincias", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
