"""Convierte el fichero de población municipal del INE (pobmunAA.xlsx, dentro de
https://www.ine.es/pob_xls/pobmun.zip) en un JSON {código INE de 5 dígitos: habitantes}.

    python tools/informe/padron_xlsx.py pobmun25.xlsx poblacion.json
"""

import json
import sys

import openpyxl


def main(src, dst):
    ws = openpyxl.load_workbook(src, read_only=True).active
    pob = {}
    for r in ws.iter_rows(values_only=True):
        cp, cm = str(r[0]).zfill(2), str(r[2]).zfill(3)
        if cp.isdigit() and cm.isdigit() and isinstance(r[4], (int, float)):
            pob[cp + cm] = int(r[4])
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(pob, fh)
    print(len(pob), "municipios,", sum(pob.values()), "habitantes")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
