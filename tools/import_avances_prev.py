"""Añade avances de 2023 al fichero estático a partir de un CSV.

    python tools/import_avances_prev.py avances_2023.csv

CSV con cabecera, separado por «;» o «,»:

    nivel;codigo;avance1;avance2
    provincia;28;40,82;53,69
    municipio;28079;41,10;54,20
    distrito;28079-01;39,00;52,10
    comunidad;12;40,82;53,69
    nacional;;40,48;53,12

Los porcentajes pueden llevar coma o punto decimal. Las filas existentes con
el mismo código se sustituyen; el resto del fichero se conserva.
"""

import csv
import json
import sys
from pathlib import Path

TARGET = Path(__file__).resolve().parent.parent / "elecciones" / "data" / "avances_prev.json"
LEVELS = {"comunidad": "communities", "provincia": "provinces",
          "municipio": "municipalities", "distrito": "districts"}


def pct(value):
    value = (value or "").strip().replace("%", "").replace(",", ".")
    return int(round(float(value) * 100)) if value else 0


def main(src):
    data = json.loads(TARGET.read_text(encoding="utf-8"))
    text = Path(src).read_text(encoding="utf-8-sig")
    delimiter = ";" if text.splitlines()[0].count(";") >= 2 else ","
    count = 0
    for row in csv.DictReader(text.splitlines(), delimiter=delimiter):
        level = row["nivel"].strip().lower()
        values = [pct(row.get("avance1")), pct(row.get("avance2"))]
        if level == "nacional":
            data["national"] = values
        elif level in LEVELS:
            data.setdefault(LEVELS[level], {})[row["codigo"].strip()] = values
        else:
            sys.exit(f"Nivel desconocido: {row['nivel']!r}")
        count += 1
    TARGET.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{count} filas importadas en {TARGET}")


if __name__ == "__main__":
    main(sys.argv[1])
