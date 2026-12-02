"""Descarga del INE los indicadores socioeconómicos por sección censal y municipio.

Fuente: Atlas de Distribución de Renta de los Hogares (ADRH, operación 353 del
INE), servido por la API JSON pública del INE (servicios.ine.es/wstempus), la
misma que consulta el servidor MCP oficial del INE (https://github.com/es-ine/mcp).
Se toma el último año publicado de dos familias de tablas, una por provincia:

- «Indicadores de renta media y mediana»: renta neta media por persona y por
  hogar y mediana de la renta por unidad de consumo.
- «Indicadores demográficos»: población, edad media, % menores de 18 años,
  % de 65 y más, tamaño medio del hogar, % hogares unipersonales y
  % población española.

    python tools/build_ine_data.py elecciones/data/ine            # último año publicado
    python tools/build_ine_data.py elecciones/data/ine/2022 2022  # un año concreto

Salida: {prov}.json -> {"year": {...}, "sections": {CUSEC: {...}}, "municipalities": {INE: {...}}}
No necesita credenciales. Se ejecuta una vez al año, cuando el INE publica el ADRH.
"""

import json
import os
import sys
import time

import httpx

BASE = "https://servicios.ine.es/wstempus/js/ES"
OPERATION = 353  # ADRH

TABLES = {
    "Indicadores de renta media y mediana": {
        "Renta neta media por persona": "renta_persona",
        "Renta neta media por hogar": "renta_hogar",
        "Mediana de la renta por unidad de consumo": "renta_mediana_uc",
    },
    "Indicadores demográficos": {
        "Población": "poblacion",
        "Edad media de la población": "edad_media",
        "Porcentaje de población menor de 18 años": "pct_menores18",
        "Porcentaje de población de 65 y más años": "pct_65mas",
        "Tamaño medio del hogar": "tam_hogar",
        "Porcentaje de hogares unipersonales": "pct_unipersonales",
        "Porcentaje de población española": "pct_espanola",
    },
}


def get(client, endpoint, **params):
    for attempt in range(4):
        try:
            r = client.get(f"{BASE}/{endpoint}", params=params)
            r.raise_for_status()
            return r.json()
        except (httpx.HTTPError, ValueError):
            if attempt == 3:
                raise
            time.sleep(2 * (attempt + 1))


def unit_code(meta):
    """Código INE de municipio (5 cifras) o sección (10 cifras) de una serie."""
    for m in meta:
        code = (m.get("Codigo") or "").strip()
        if code.isdigit() and len(code) in (5, 10):
            return code
    return None


def indicator(meta, names):
    for m in meta:
        if m.get("Nombre") in names:
            return names[m["Nombre"]]
    return None


def is_base(meta):
    """Descarta las series derivadas (variaciones, etc.): solo el dato base."""
    return not any(m.get("T3_Variable") == "Tipo de dato" and m.get("Nombre") != "Dato base" for m in meta)


def main(dst, year=None):
    os.makedirs(dst, exist_ok=True)
    out = {}
    with httpx.Client(timeout=120, headers={"User-Agent": "resultadoselectoralesendirecto/1.0"}) as client:
        tables = get(client, f"TABLAS_OPERACION/{OPERATION}")
        for t in tables:
            names = TABLES.get(t["Nombre"])
            if not names:
                continue
            # La tabla completa supera el límite de volumen de la API: se pide
            # indicador a indicador con el filtro tv=<variable>:<valor>, igual
            # que hace el MCP del INE en su paso 5.
            groups = get(client, f"GRUPOS_TABLA/{t['Id']}")
            values = [v for g in groups for v in get(client, f"VALORES_GRUPOSTABLA/{t['Id']}/{g['Id']}")
                      if v.get("Nombre") in names]
            n = 0
            for v in values:
                when = {"date": f"{year}0101"} if year else {"nult": 1}
                series = get(client, f"DATOS_TABLA/{t['Id']}", tip="AM",
                             tv=f"{v['FK_Variable']}:{v['Id']}", **when)
                if not isinstance(series, list):
                    print("  aviso:", t["Id"], v["Nombre"], series)
                    continue
                for s in series:
                    meta = s.get("MetaData") or []
                    code, key = unit_code(meta), indicator(meta, names)
                    if not code or not key or not is_base(meta) or not s.get("Data"):
                        continue
                    obs = s["Data"][-1]
                    if obs.get("Valor") is None:
                        continue
                    prov = out.setdefault(code[:2], {"year": {}, "sections": {}, "municipalities": {}})
                    bucket = prov["sections" if len(code) == 10 else "municipalities"]
                    bucket.setdefault(code, {})[key] = obs["Valor"]
                    prov["year"][key] = max(prov["year"].get(key, 0), obs.get("Anyo") or 0)
                    prov.setdefault("tables", set()).add(t["Id"])
                    n += 1
            print(f"tabla {t['Id']:>6} {t['Nombre'][:40]:40} {n:>6} valores")
    for prov, data in sorted(out.items()):
        data["tables"] = sorted(data["tables"])
        data["source"] = "INE · Atlas de Distribución de Renta de los Hogares (ADRH)"
        with open(os.path.join(dst, f"{prov}.json"), "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
        print(prov, len(data["sections"]), "secciones", len(data["municipalities"]), "municipios")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
