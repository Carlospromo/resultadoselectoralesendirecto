#!/usr/bin/env python3
"""Día 4: edificios del Catastro (INSPIRE, tema Buildings) reducidos a un punto por edificio.

Pensado para ejecutarse en el ordenador del usuario: los servidores del Catastro no responden desde el
entorno en la nube. Solo usa la biblioteca estándar de Python (3.8 o posterior), sin instalar nada:

    python3 catastro_edificios.py --prueba                 # un municipio pequeño, para comprobar que va
    python3 catastro_edificios.py                          # toda España (régimen común), reanudable
    python3 catastro_edificios.py --provincias 28 41       # solo algunas provincias

Qué hace, municipio a municipio:

1. Lee el índice ATOM del Catastro (www.catastro.hacienda.gob.es/INSPIRE/buildings/ES.SDGC.BU.atom.xml),
   que enlaza un índice por provincia, y este un ZIP por municipio.
2. Descarga el ZIP del municipio a un fichero temporal, lee el GML de edificios (*.building.gml) y lo borra.
3. De cada edificio guarda una fila: referencia, sistema de coordenadas, centroide de la huella, superficie
   de la huella, viviendas, inmuebles, uso, estado, año de construcción y superficie construida oficial.

Salida en la carpeta --salida (por defecto ./catastro_edificios):

* PP/MMMMM.csv.gz: un fichero por municipio (código del Catastro), que marca el municipio como hecho.
  Si se corta, al volver a lanzarlo se salta lo ya hecho.
* catastro_edificios_PP.csv.gz: al terminar cada provincia, todos sus municipios juntos. **Estos son los
  ficheros que hay que subir** (uno por provincia, de unos pocos MB a unos 30 MB).
* registro.json: municipios hechos, edificios, errores y fechas.

Navarra y el País Vasco no están: tienen catastro foral propio y no publican en este servicio.

Buenas prácticas con el servidor: una sola descarga a la vez, una pausa entre peticiones (--pausa,
1 s por defecto), un User-Agent que identifica el proyecto, reintentos con espera creciente solo ante
errores de red o 5xx (un 403 o un 404 no se reintenta) y TLS siempre verificado. Si Python no encuentra
los certificados raíz (pasa en macOS con el Python de python.org), ejecuta una vez «Install
Certificates.command» de la carpeta de Python; no desactives la verificación.

Los datos del Catastro son de uso libre con cita de la fuente: «Dirección General del Catastro».
"""

import argparse
import csv
import datetime as dt
import gzip
import http.client
import io
import json
import os
import re
import shutil
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

INDICE = "https://www.catastro.hacienda.gob.es/INSPIRE/buildings/ES.SDGC.BU.atom.xml"
UA = "resultadoselectoralesendirecto-espacial/1.0 (descarga de edificios INSPIRE)"
NO_REINTENTAR = {400, 401, 403, 404, 410}
COLUMNAS = ["ref", "epsg", "x", "y", "huella_m2", "viviendas", "inmuebles", "uso", "estado",
            "anio_construccion", "sup_construida_m2"]
PRUEBA = ("42", "42")          # Soria: provincia pequeña; con --prueba se hace solo su primer municipio


def local(tag):
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


# ---------------------------------------------------------------- red

def contexto_tls():
    ctx = ssl.create_default_context()
    for var in ("SSL_CERT_FILE", "REQUESTS_CA_BUNDLE"):
        f = os.getenv(var)
        if f and os.path.exists(f):
            ctx.load_verify_locations(cafile=f)
    return ctx


CTX = None


def codificar(url):
    """Codifica espacios y letras como la ñ del nombre del municipio en la ruta (sin tocar lo ya codificado)."""
    p = urllib.parse.urlsplit(url.strip())
    return urllib.parse.urlunsplit((p.scheme, p.netloc, urllib.parse.quote(p.path, safe="/%"), p.query, p.fragment))


def pedir(url, destino=None, intentos=4, pausa=1.0):
    """Descarga url (a memoria o al fichero destino). Reintenta solo errores de red y 5xx."""
    global CTX
    CTX = CTX or contexto_tls()
    url = codificar(url.replace("http://", "https://", 1))
    for i in range(intentos):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=300, context=CTX) as r:
                if destino is None:
                    datos = r.read()
                else:
                    with open(destino, "wb") as f:
                        shutil.copyfileobj(r, f, 1 << 20)
                    datos = None
            time.sleep(pausa)
            return datos
        except urllib.error.HTTPError as e:
            if e.code in NO_REINTENTAR or i == intentos - 1:
                raise
        except (urllib.error.URLError, OSError) as e:
            if isinstance(getattr(e, "reason", None), ssl.SSLCertVerificationError):
                sys.exit("Error de certificado TLS. En macOS ejecuta «Install Certificates.command» de la carpeta "
                         "de Python. No desactives la verificación.")
            if i == intentos - 1:
                raise
        espera = 10 * (i + 1)
        print(f"    reintento en {espera} s: {url}", flush=True)
        time.sleep(espera)


def enlaces(xml_bytes):
    """Todos los href de los <link> de un índice ATOM (sin depender del espacio de nombres)."""
    raiz = ET.fromstring(xml_bytes)
    out = []
    for el in raiz.iter():
        if local(el.tag) == "link" and el.get("href"):
            out.append(el.get("href").strip())
    return out


def provincias(indice):
    """{código de provincia: url del índice provincial}."""
    out = {}
    for h in enlaces(indice):
        m = re.search(r"/(\d{2})/[^/]*\.xml$", h)
        if m:
            out[m.group(1)] = h
    return out


def municipios(indice_prov):
    """{código de municipio del Catastro (5 cifras): url del ZIP}."""
    out = {}
    for h in enlaces(indice_prov):
        m = re.search(r"A\.ES\.SDGC\.BU\.(\d{5})\.zip$", h, re.I)
        if m:
            out[m.group(1)] = h
    return out


# ---------------------------------------------------------------- GML

def epsg_de(srs):
    m = re.search(r"(\d{4,5})\D*$", srs or "")
    return int(m.group(1)) if m else None


def anillo(pos, dim):
    v = [float(t) for t in pos.split()]
    return list(zip(v[0::dim], v[1::dim]))


def area_centroide(pts):
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]):
        c = x0 * y1 - x1 * y0
        a += c
        cx += (x0 + x1) * c
        cy += (y0 + y1) * c
    if abs(a) < 1e-9:
        n = len(pts) or 1
        return 0.0, sum(p[0] for p in pts) / n, sum(p[1] for p in pts) / n
    return abs(a) / 2, cx / (3 * a), cy / (3 * a)


def edificio(b):
    """Una fila a partir de un elemento <Building> del GML del Catastro."""
    fila = dict.fromkeys(COLUMNAS, "")
    fila["ref"] = b.get("{http://www.opengis.net/gml/3.2}id") or b.get("gml:id") or ""
    srs, area, sx, sy = None, 0.0, 0.0, 0.0
    huecos = 0.0
    for el in b.iter():
        n = local(el.tag)
        if el.get("srsName") and srs is None:
            srs = el.get("srsName")
        if n in ("exterior", "interior"):
            for p in el.iter():
                if local(p.tag) == "posList" and p.text:
                    dim = int(p.get("srsDimension") or 2)
                    a, cx, cy = area_centroide(anillo(p.text, dim))
                    if n == "exterior":
                        area += a
                        sx += cx * a
                        sy += cy * a
                    else:
                        huecos += a
        elif n == "localId" and not fila["ref"]:
            fila["ref"] = (el.text or "").strip()
        elif n == "numberOfDwellings":
            fila["viviendas"] = (el.text or "").strip()
        elif n == "numberOfBuildingUnits":
            fila["inmuebles"] = (el.text or "").strip()
        elif n == "currentUse":
            fila["uso"] = (el.text or "").strip()
        elif n == "conditionOfConstruction":
            fila["estado"] = (el.text or "").strip()
        elif n == "dateOfConstruction" and not fila["anio_construccion"]:
            for d in el.iter():
                m = re.match(r"\s*(\d{4})", d.text or "")
                if m:
                    fila["anio_construccion"] = m.group(1)
                    break
        elif n == "OfficialArea" and not fila["sup_construida_m2"]:
            for d in el.iter():
                if local(d.tag) == "value" and d.text:
                    fila["sup_construida_m2"] = d.text.strip()
    fila["ref"] = fila["ref"].replace("ES.SDGC.BU.", "")
    fila["epsg"] = epsg_de(srs) or ""
    if area > 0:
        fila["x"], fila["y"] = round(sx / area, 2), round(sy / area, 2)
        fila["huella_m2"] = round(area - huecos, 1)
    return fila


def leer_gml(f):
    """Itera las filas de un *.building.gml sin cargarlo entero en memoria."""
    for ev, el in ET.iterparse(f, events=("end",)):
        if local(el.tag) == "Building":
            yield edificio(el)
            el.clear()


def procesar_zip(path):
    with zipfile.ZipFile(path) as z:
        gml = [n for n in z.namelist() if n.lower().endswith(".building.gml")]
        if not gml:
            raise ValueError("el ZIP no trae *.building.gml: " + ", ".join(z.namelist()))
        with z.open(gml[0]) as f:
            yield from leer_gml(f)


def escribir(path, filas):
    tmp = path + ".tmp"
    n = 0
    with gzip.open(tmp, "wt", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNAS)
        w.writeheader()
        for fila in filas:
            w.writerow(fila)
            n += 1
    os.replace(tmp, path)
    return n


def juntar(carpeta, destino):
    tmp = destino + ".tmp"
    n = 0
    with gzip.open(tmp, "wt", encoding="utf-8", newline="") as out:
        w = csv.writer(out)
        w.writerow(["municipio_dgc"] + COLUMNAS)
        for nombre in sorted(os.listdir(carpeta)):
            if not nombre.endswith(".csv.gz"):
                continue
            with gzip.open(os.path.join(carpeta, nombre), "rt", encoding="utf-8", newline="") as f:
                r = csv.reader(f)
                next(r, None)
                for fila in r:
                    w.writerow([nombre[:5]] + fila)
                    n += 1
    os.replace(tmp, destino)
    return n


# ---------------------------------------------------------------- principal

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--salida", default="catastro_edificios")
    ap.add_argument("--provincias", nargs="*", help="códigos de provincia (por defecto, todas)")
    ap.add_argument("--pausa", type=float, default=1.0, help="segundos entre peticiones (mínimo 0,5)")
    ap.add_argument("--prueba", action="store_true", help="solo el primer municipio de Soria")
    a = ap.parse_args(argv)
    pausa = max(0.5, a.pausa)
    os.makedirs(a.salida, exist_ok=True)
    reg_path = os.path.join(a.salida, "registro.json")
    reg = {"municipios": {}, "errores": {}}
    if os.path.exists(reg_path):
        with open(reg_path, encoding="utf-8") as f:
            reg = json.load(f)

    def guardar():
        reg["actualizado"] = dt.datetime.now().replace(microsecond=0).isoformat()
        with open(reg_path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(reg, f, ensure_ascii=False, indent=1)
        os.replace(reg_path + ".tmp", reg_path)

    print("Índice:", INDICE, flush=True)
    provs = provincias(pedir(INDICE, pausa=pausa))
    if not provs:
        sys.exit("El índice del Catastro no enlaza ninguna provincia; quizá cambió el formato.")
    elegidas = [PRUEBA[0]] if a.prueba else (a.provincias or sorted(provs))
    t0 = time.time()
    for p in elegidas:
        if p not in provs:
            print(f"provincia {p}: no está en el índice (Navarra y el País Vasco no publican aquí)")
            continue
        try:
            muns = municipios(pedir(provs[p], pausa=pausa))
        except (urllib.error.URLError, http.client.HTTPException, OSError, ET.ParseError) as e:
            reg["errores"]["provincia " + p] = f"{type(e).__name__}: {e}"[:300]
            print(f"provincia {p}: ERROR al leer su índice: {e}", flush=True)
            guardar()
            continue
        reg["errores"].pop("provincia " + p, None)
        if a.prueba:
            muns = dict(sorted(muns.items())[:1])
        carpeta = os.path.join(a.salida, p)
        os.makedirs(carpeta, exist_ok=True)
        print(f"provincia {p}: {len(muns)} municipios", flush=True)
        for i, (m, url) in enumerate(sorted(muns.items()), 1):
            destino = os.path.join(carpeta, f"{m}.csv.gz")
            if os.path.exists(destino):
                continue
            fd, tmpzip = tempfile.mkstemp(suffix=".zip")
            os.close(fd)
            try:
                pedir(url, tmpzip, pausa=pausa)
                n = escribir(destino, procesar_zip(tmpzip))
                reg["municipios"][m] = {"edificios": n, "bytes_zip": os.path.getsize(tmpzip),
                                        "fecha": dt.date.today().isoformat()}
                reg["errores"].pop(m, None)
                print(f"  {p} {i:>4}/{len(muns)} {m}: {n} edificios", flush=True)
            except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError, zipfile.BadZipFile,
                    ET.ParseError) as e:
                reg["errores"][m] = f"{type(e).__name__}: {e}"[:300]
                print(f"  {p} {m}: ERROR {e}", flush=True)
            finally:
                os.remove(tmpzip)
            guardar()
        hechos = [m for m in muns if os.path.exists(os.path.join(carpeta, f"{m}.csv.gz"))]
        if len(hechos) == len(muns) and not a.prueba:
            n = juntar(carpeta, os.path.join(a.salida, f"catastro_edificios_{p}.csv.gz"))
            print(f"provincia {p} completa: {n} edificios → catastro_edificios_{p}.csv.gz", flush=True)
        else:
            print(f"provincia {p}: {len(hechos)} de {len(muns)} municipios; vuelve a lanzarlo para completar", flush=True)
    errores = len(reg["errores"])
    print(f"Hecho en {(time.time() - t0) / 60:.1f} min. {len(reg['municipios'])} municipios, {errores} con error"
          + (" (vuelve a lanzarlo para reintentarlos)" if errores else "") + ".")
    if a.prueba:
        m = next(iter(reg["municipios"]), None)
        if m:
            with gzip.open(os.path.join(a.salida, PRUEBA[0], f"{m}.csv.gz"), "rt", encoding="utf-8") as f:
                print("Primeras filas:\n" + "".join(f.readline() for _ in range(4)))
    return 1 if errores else 0


if __name__ == "__main__":
    sys.exit(main())
