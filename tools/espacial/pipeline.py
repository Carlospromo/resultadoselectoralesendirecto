"""Día 1 del modelo espacial, de principio a fin: descarga, geometrías, equivalencias y validación.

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
import serie  # noqa: E402
import validar  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--datos")
    ap.add_argument("--malla", type=int, default=2026)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--sin-descarga", action="store_true", help="usar solo lo ya descargado")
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
    return rc or serie.main(base + ["--malla", str(a.malla)])   # día 2: serie del Congreso en la malla


if __name__ == "__main__":
    sys.exit(main())
