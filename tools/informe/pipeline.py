"""Cadena completa del análisis postelectoral: de los ficheros del recuento a los datos de la web.

Ejecuta, en orden, los scripts de tools/informe y termina con exportar.py, que comprueba que todo
cuadra antes de escribir. Cada paso solo se repite si sus entradas son más recientes que su salida
(o con --rehacer).

Entrada (--entrada DIR), con la misma estructura que usa el informe:

    DIR/mesas26/getEscrutinio_XX.csv, getAvances_XX.csv   # recuento por mesa, 52 provincias
    DIR/espana.json                                         # tools/informe/datos_espana.py
    DIR/poblacion2025.json                                  # tools/informe/padron_xlsx.py
    DIR/tot26.json                                          # totales del envío (getEscrutinioTotales)

Los ficheros intermedios van a --trabajo (por defecto DIR/trabajo). Necesita numpy y scipy
(transferencias, melilla); el resto, solo la biblioteca estándar y openpyxl para los Excel.

    python tools/informe/pipeline.py --entrada DIR [--trabajo DIR] [--publico DIR] [--interno DIR]
                                     [--desde paso] [--solo paso] [--rehacer] [--sin-melilla]

Nunca descarga nada: las credenciales de la API no deben pasar por aquí. Para descargar el recuento
usa las rutas documentadas de la API con ELECTORAL_API_USER / ELECTORAL_API_PASSWORD.
"""

import argparse
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))


def pasos(E, W, melilla=True):
    """[(nombre, script, argumentos, entradas, salidas)]"""
    m = os.path.join(E, "mesas26")
    sec, der, ana = (os.path.join(W, f) for f in ("secciones.json", "analisis_secciones.json", "analisis.json"))
    tr, ati, pri, esc, mel = (os.path.join(W, f) for f in ("transferencias.json", "atipicas.json", "prioritarias.json",
                                                           "escenarios.json", "melilla.json"))
    tot = os.path.join(E, "tot26.json")
    xl = lambda n: os.path.join(W, n)  # noqa: E731
    out = [
        ("secciones", "datos_secciones.py", [m, os.path.join(E, "espana.json"), os.path.join(E, "poblacion2025.json"), sec],
         [m, os.path.join(E, "espana.json"), os.path.join(E, "poblacion2025.json")], [sec]),
        ("analisis", "analisis_secciones.py", [sec, ana], [sec], [ana, der]),
        ("atipicas", "mesas_atipicas.py", [m, os.path.join(E, "espana.json"), tot, ati, xl("Mesas_atipicas_29N_2026.xlsx")],
         [m, tot], [ati]),
        ("transferencias", "transferencias.py", [sec, der, tr], [sec, der], [tr]),
        ("prioritarias", "secciones_prioritarias.py", [sec, der, tr, tot, pri, xl("Secciones_prioritarias_PP_29N_2026.xlsx"), ati],
         [sec, der, tr, tot, ati], [pri]),
        ("escenarios", "escenarios_escanos.py", [sec, tr, pri, tot, esc, xl("Escenarios_escanos_29N_2026.xlsx")],
         [sec, tr, pri, tot], [esc]),
    ]
    if melilla:
        out.append(("melilla", "melilla.py", [m, sec, tr, mel, xl("Melilla_mesa_a_mesa_29N_2026.xlsx")], [m, sec, tr], [mel]))
    return out


def mtime(p):
    if os.path.isdir(p):
        return max((os.path.getmtime(os.path.join(p, f)) for f in os.listdir(p)), default=0)
    return os.path.getmtime(p) if os.path.exists(p) else 0


def al_dia(entradas, salidas):
    return all(os.path.exists(s) for s in salidas) and min(mtime(s) for s in salidas) >= max(mtime(e) for e in entradas)


def comprobar_entrada(E):
    falta = [f for f in ("espana.json", "poblacion2025.json", "tot26.json") if not os.path.exists(os.path.join(E, f))]
    m = os.path.join(E, "mesas26")
    for n in range(1, 53):
        for k in ("getEscrutinio", "getAvances"):
            f = os.path.join(m, f"{k}_{n:02d}.csv")
            if not os.path.exists(f):
                falta.append(os.path.relpath(f, E))
    return falta


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--entrada", required=True)
    ap.add_argument("--trabajo")
    ap.add_argument("--publico", default=os.path.join(ROOT, "elecciones", "data", "analisis"))
    ap.add_argument("--interno", default=os.getenv("INTERNAL_DATA_DIR") or os.path.join(ROOT, ".interno"))
    ap.add_argument("--desde", help="empieza en este paso (los anteriores no se tocan)")
    ap.add_argument("--solo", help="ejecuta solo este paso (y no exporta)")
    ap.add_argument("--rehacer", action="store_true", help="repite los pasos aunque estén al día")
    ap.add_argument("--sin-melilla", action="store_true")
    ap.add_argument("--forzar", action="store_true", help="exporta aunque falle alguna comprobación")
    a = ap.parse_args(argv)
    E = os.path.abspath(a.entrada)
    W = os.path.abspath(a.trabajo or os.path.join(E, "trabajo"))
    falta = comprobar_entrada(E)
    if falta:
        print("Faltan ficheros de entrada:\n  " + "\n  ".join(falta[:20]), file=sys.stderr)
        return 2
    os.makedirs(W, exist_ok=True)
    lista = pasos(E, W, not a.sin_melilla)
    nombres = [p[0] for p in lista]
    for x in (a.desde, a.solo):
        if x and x not in nombres:
            print(f"Paso desconocido: {x}. Pasos: {', '.join(nombres)}", file=sys.stderr)
            return 2
    activo = a.desde is None
    for nombre, script, args, ent, sal in lista:
        activo = activo or nombre == a.desde
        if not activo or (a.solo and nombre != a.solo):
            continue
        if not a.rehacer and not a.solo and al_dia(ent, sal):
            print(f"· {nombre}: al día")
            continue
        print(f"· {nombre}: {script}", flush=True)
        t = time.time()
        # semilla fija: los conjuntos de Python se recorren siempre igual y la salida es reproducible
        r = subprocess.run([sys.executable, os.path.join(HERE, script)] + args, cwd=ROOT,
                           env={**os.environ, "PYTHONHASHSEED": "0"},
                           stdout=subprocess.DEVNULL if not os.getenv("PIPELINE_VERBOSE") else None)
        if r.returncode:
            print(f"  error en {nombre} (código {r.returncode})", file=sys.stderr)
            return r.returncode
        print(f"  {time.time() - t:.0f} s")
    if a.solo:
        return 0
    sys.path.insert(0, HERE)
    import exportar
    args = ["--trabajo", W, "--mesas", os.path.join(E, "mesas26"), "--totales", os.path.join(E, "tot26.json"),
            "--publico", a.publico, "--interno", a.interno] + (["--forzar"] if a.forzar else [])
    return exportar.main(args)


if __name__ == "__main__":
    sys.exit(main())
