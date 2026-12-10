#!/usr/bin/env python3
"""Día 4: edificios de los catastros forales (Navarra y País Vasco), con la misma salida que catastro_edificios.py.

    python3 tools/espacial/catastro_foral.py [--salida .espacial/catastro] [--provincias 01 20 31 48]

Navarra, Álava, Gipuzkoa y Bizkaia no publican en el Catastro estatal: cada una tiene su catastro y su
servicio INSPIRE de descarga de edificios (modelo 4.0). Solo biblioteca estándar de Python:

* 01 Álava: GeoAraba, un ZIP con un GML por municipio (ETRS89 UTM 30, EPSG:25830).
* 20 Gipuzkoa: b5m, un ZIP con un único GML de toda la provincia (EPSG:3042: UTM 30 con ejes norte, este).
* 31 Navarra: Registro de la Riqueza Territorial (IDENA), índice ATOM con un ZIP por municipio (EPSG:4258,
  latitud y longitud).
* 48 Bizkaia: Diputación Foral, índice ATOM con un ZIP por municipio (EPSG:4258).

Cada edificio queda en una fila con las columnas del Catastro estatal más «plantas» (sobre rasante). Las
coordenadas salen como x = este o longitud e y = norte o latitud, con su EPSG (25830 o 4258); la huella,
siempre en m². Reanudable: cada municipio (o cada ZIP provincial) se guarda en SALIDA/PP/<unidad>.csv.gz y
no se repite; al completar una provincia se juntan en SALIDA/catastro_edificios_PP.csv.gz.

Licencias (citar la fuente): Álava, CC BY 4.0 «Diputación Foral de Álava»; Gipuzkoa, CC BY-SA
«Gipuzkoako Foru Aldundia»; Navarra, «Gobierno de Navarra, Registro de la Riqueza Territorial»; Bizkaia,
«Diputación Foral de Bizkaia».
"""

import argparse
import csv
import datetime as dt
import gzip
import http.client
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import xml.etree.ElementTree as ET
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import catastro_edificios as C  # noqa: E402

COLUMNAS = ["municipio"] + C.COLUMNAS + ["plantas"]
FUENTES = {
    "01": {"nombre": "Araba/Álava", "zip": "https://geo.araba.eus/deskargak/INSPIRE/BU/GML/25830/BU_25830_GML.zip",
           "prefijo": "ES.AFA.BU.", "municipio_gml": r"BU\.(\d{4})_"},
    "20": {"nombre": "Gipuzkoa", "zip": "https://b5m.gipuzkoa.eus/inspire/download/GML/ES.GFA.BU.zip",
           "prefijo": "ES.GFA.BU.", "excluir": r"\.BUO\.gml$"},
    "31": {"nombre": "Navarra", "prefijo": "ES.RRTN.BU.",
           "atom": "https://filescartografia.navarra.es/2_CARTOGRAFIA_TEMATICA/2_7_CATASTRO/2_7_3_INSPIRE_ATOM/"
                   "2_7_3_2_BU/Buildings_ServiceATOM_Navarra.xml",
           "patron": r"BU_Navarra_(\d+)\.gml\.zip$"},
    "48": {"nombre": "Bizkaia", "prefijo": "ES.BFA.BU.",
           "atom": "https://apli.bizkaia.eus/apps/Danok/INSPIRE/buildings.xml",
           "patron": r"ES\.BFA\.BU\.(\d+)\.zip$"},
}


def unidades(prov, f, pausa):
    """[(unidad, url)]: un ZIP por municipio (ATOM) o un único ZIP provincial."""
    if "zip" in f:
        return [("provincia", f["zip"])]
    out = {}
    for h in C.enlaces(C.pedir(f["atom"], pausa=pausa)):
        m = re.search(f["patron"], h, re.I)
        if m:
            out[m.group(1).zfill(3)] = h
    if not out:
        raise ValueError(f"el índice de {f['nombre']} no enlaza ningún ZIP; quizá cambió el formato")
    return sorted(out.items())


def filas_zip(path, f, unidad):
    """Edificios de todos los GML del ZIP, con su municipio (del nombre del ZIP o del GML)."""
    with zipfile.ZipFile(path) as z:
        gmls = [n for n in z.namelist() if n.lower().endswith(".gml")
                and not (f.get("excluir") and re.search(f["excluir"], n, re.I))]
        if not gmls:
            raise ValueError("el ZIP no trae GML: " + ", ".join(z.namelist()))
        for g in sorted(gmls):
            mun = unidad if unidad != "provincia" else ""
            if f.get("municipio_gml"):
                m = re.search(f["municipio_gml"], g)
                mun = m.group(1) if m else mun
            with z.open(g) as fh:
                for ev, el in ET.iterparse(fh, events=("end",)):
                    if C.local(el.tag) == "Building":
                        fila = C.edificio(el, f["prefijo"])
                        fila["municipio"] = mun
                        yield fila
                        el.clear()


def escribir(path, filas):
    tmp = path + ".tmp"
    n = 0
    with gzip.open(tmp, "wt", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=COLUMNAS, extrasaction="ignore")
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
        w.writerow(COLUMNAS)
        for nombre in sorted(os.listdir(carpeta)):
            if nombre.endswith(".csv.gz"):
                with gzip.open(os.path.join(carpeta, nombre), "rt", encoding="utf-8", newline="") as fh:
                    r = csv.reader(fh)
                    next(r, None)
                    for fila in r:
                        w.writerow(fila)
                        n += 1
    os.replace(tmp, destino)
    return n


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--salida", default="catastro_edificios")
    ap.add_argument("--provincias", nargs="*", default=sorted(FUENTES))
    ap.add_argument("--pausa", type=float, default=1.0)
    a = ap.parse_args(argv)
    pausa = max(0.5, a.pausa)
    os.makedirs(a.salida, exist_ok=True)
    reg_path = os.path.join(a.salida, "registro_foral.json")
    reg = {"unidades": {}, "errores": {}, "provincias": {}}
    if os.path.exists(reg_path):
        with open(reg_path, encoding="utf-8") as fh:
            reg = json.load(fh)

    def guardar():
        reg["actualizado"] = dt.datetime.now().replace(microsecond=0).isoformat()
        with open(reg_path + ".tmp", "w", encoding="utf-8") as fh:
            json.dump(reg, fh, ensure_ascii=False, indent=1)
        os.replace(reg_path + ".tmp", reg_path)

    t0 = time.time()
    errores = 0
    for p in a.provincias:
        f = FUENTES.get(p)
        if not f:
            print(f"provincia {p}: no es foral (usa catastro_edificios.py)")
            continue
        try:
            us = unidades(p, f, pausa)
        except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError, ET.ParseError) as e:
            reg["errores"][p] = f"{type(e).__name__}: {e}"[:300]
            print(f"{f['nombre']}: ERROR al leer el índice: {e}", flush=True)
            errores += 1
            guardar()
            continue
        carpeta = os.path.join(a.salida, p)
        os.makedirs(carpeta, exist_ok=True)
        print(f"{f['nombre']} ({p}): {len(us)} ficheros", flush=True)
        for i, (u, url) in enumerate(us, 1):
            destino = os.path.join(carpeta, f"{u}.csv.gz")
            clave = f"{p}/{u}"
            if os.path.exists(destino):
                continue
            fd, tmpzip = tempfile.mkstemp(suffix=".zip")
            os.close(fd)
            try:
                C.pedir(url, tmpzip, pausa=pausa)
                n = escribir(destino, filas_zip(tmpzip, f, u))
                reg["unidades"][clave] = {"edificios": n, "bytes_zip": os.path.getsize(tmpzip), "url": url,
                                          "fecha": dt.date.today().isoformat()}
                reg["errores"].pop(clave, None)
                print(f"  {p} {i:>3}/{len(us)} {u}: {n} edificios", flush=True)
            except (urllib.error.URLError, http.client.HTTPException, OSError, ValueError, zipfile.BadZipFile,
                    ET.ParseError) as e:
                reg["errores"][clave] = f"{type(e).__name__}: {e}"[:300]
                errores += 1
                print(f"  {p} {u}: ERROR {e}", flush=True)
            finally:
                os.remove(tmpzip)
            guardar()
        hechos = [u for u, _ in us if os.path.exists(os.path.join(carpeta, f"{u}.csv.gz"))]
        if len(hechos) == len(us):
            n = juntar(carpeta, os.path.join(a.salida, f"catastro_edificios_{p}.csv.gz"))
            reg["provincias"][p] = {"nombre": f["nombre"], "edificios": n, "ficheros": len(us),
                                    "fecha": dt.date.today().isoformat()}
            guardar()
            print(f"{f['nombre']} completa: {n} edificios → catastro_edificios_{p}.csv.gz", flush=True)
        else:
            print(f"{f['nombre']}: {len(hechos)} de {len(us)}; vuelve a lanzarlo para completar", flush=True)
    print(f"Hecho en {(time.time() - t0) / 60:.1f} min; {errores} errores.")
    return 1 if errores else 0


if __name__ == "__main__":
    sys.exit(main())
