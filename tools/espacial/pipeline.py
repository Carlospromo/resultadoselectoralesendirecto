"""Modelo espacial de principio a fin: descarga, geometrías, equivalencias, validación (día 1), serie del
Congreso (día 2) e indicadores del INE (día 3) en la malla.

    pip install -r tools/espacial/requirements.txt
    python tools/espacial/pipeline.py [--datos DIR] [--malla 2026] [--workers 4] [--sin-descarga]

Los datos en bruto y las geometrías normalizadas quedan en DIR (por defecto .espacial/, fuera de git, o
ESPACIAL_DATA_DIR). Al repositorio solo van las tablas de equivalencias y el resumen de la validación
(elecciones/data/espacial/). Termina con error si falla alguna comprobación obligatoria.
"""

import argparse
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import descargar  # noqa: E402
import equivalencias  # noqa: E402
import geometrias  # noqa: E402
import ine  # noqa: E402
import serie  # noqa: E402
import validar  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--sin-descarga", action="store_true", help="usar solo lo ya descargado")
    ap.add_argument("--actualizar-ine", action="store_true", help="volver a pedir el ADRH a la API del INE")
    a = ap.parse_args(argv)
    base = ["--datos", a.datos] if a.datos else []
    if not a.sin_descarga:
        descargar.main(base + ["--dia", "1"])
    geometrias.main(base)
    anios = geometrias.anios_disponibles(descargar.datos_dir(a.datos))
    if a.malla not in anios:
        sys.exit(f"Falta la cartografía de la malla ({a.malla})")
    equivalencias.main(base + ["--malla", str(a.malla), "--workers", str(a.workers)])
    rc = validar.main(base + ["--malla", str(a.malla)])
    rc = rc or serie.main(base + ["--malla", str(a.malla)])     # día 2: serie del Congreso en la malla
    if rc:
        return rc
    d = descargar.datos_dir(a.datos)                              # día 3: ADRH del INE en la malla
    if a.actualizar_ine or not os.path.exists(os.path.join(d, "ine", "adrh.json")):
        if a.actualizar_ine and os.path.isdir(os.path.join(d, "ine", "tablas")):
            import shutil
            shutil.rmtree(os.path.join(d, "ine", "tablas"))      # la caché por tabla es solo para reanudar
        ine.descargar(d)
    return ine.proyectar(d, a.malla)


if __name__ == "__main__":
    sys.exit(main())
