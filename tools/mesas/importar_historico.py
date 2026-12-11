"""Carga en la plataforma los resultados por mesa de Infoelectoral: Congreso, municipales y europeas.

    python tools/mesas/importar_historico.py elecciones/data/raw/02201911_MESA.zip [...] [--datos .espacial]
    python tools/mesas/importar_historico.py elecciones/data/raw/07201905_MESA.zip elecciones/data/raw/04202305_MESA.zip

El tipo sale del nombre de los ficheros del ZIP (02 Congreso, 04 municipales, 07 Parlamento Europeo).

Para cada ZIP oficial:
1. lo revisa con validar_infoelectoral.py; si falla alguna comprobación grave, no lo carga
   (salvo --forzar);
2. agrega las mesas por sección censal y escribe elecciones/data/historico/{congreso|municipales|europeas}_AAAAMM.json:
   columnas id, c (censo de escrutinio), v (votantes), n (nulos), b (blancos), m (mesas), x (mesas sin
   escrutar: con censo y avances pero sin votos en el fichero), los grupos de parties.HIST_GROUPS y, en
   «p», los votos de cada candidatura con votos (por código del fichero 03);
   En municipales añade «concejales»: concejales de cada candidatura por municipio (fichero 06).
3. guarda el CERA por provincia, los totales nacionales y el resumen de la revisión, y actualiza
   elecciones/data/historico/revision.json, que muestra la zona interna. La clave del Congreso es
   AAAAMM (como hasta ahora); la de las demás, «municipales_AAAAMM» o «europeas_AAAAMM».

Los votos por mesa siguen en el ZIP (elecciones.infoelectoral.read_zip los lee).
"""

import argparse
import collections
import datetime as dt
import json
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, ROOT)
sys.path.insert(0, HERE)
from elecciones.parties import HIST_GROUPS, hist_group_of  # noqa: E402
import validar_infoelectoral as V  # noqa: E402

SALIDA = os.path.join(ROOT, "elecciones", "data", "historico")


def n(s):
    s = s.strip()
    return int(s) if s.isdigit() else 0


def importar(zpath, datos=None, forzar=False):
    R = V.revisar(zpath, datos)
    graves = [c for c in R.checks if not c["ok"] and c["grave"]]
    if graves and not forzar:
        raise SystemExit(f"{os.path.basename(zpath)}: {len(graves)} comprobaciones graves fallan; no se carga")
    with zipfile.ZipFile(zpath) as z:
        F = {os.path.basename(x)[:2]: z.read(x).decode("latin-1").splitlines() for x in z.namelist() if x.upper().endswith(".DAT")}
    proc = R.datos["proceso"]
    if "eleccion" not in proc:
        raise SystemExit(f"{os.path.basename(zpath)}: tipo de elección no admitido")
    clave = f"{proc['anio']}{proc['mes']:02d}"
    eleccion = proc["eleccion"]
    cands = {x[8:14]: {"s": x[14:64].strip(), "cab": x[226:232]} for x in F["03"]}
    for c in cands.values():
        cab = cands.get(c["cab"], {}).get("s") if c["cab"].strip("0") else None
        c["g"] = hist_group_of(c["s"], cab)
        c["cab"] = cab or c["s"]
    grupos = [k for k, _ in HIST_GROUPS]

    sec = {}
    cera = {}
    for x in F["09"]:
        prov, mun, dist, s, mesa = x[11:13], x[13:16], x[16:18], x[18:21], x[22]
        rec = {"c": n(x[30:37]), "b": n(x[65:72]), "nu": n(x[72:79]), "cand": n(x[79:86]), "av2": n(x[58:65])}
        if mun == "999":
            if prov != "99" and x[9:11] != "99":
                cera[prov] = {"c": rec["c"], "v": rec["b"] + rec["nu"] + rec["cand"], "n": rec["nu"], "b": rec["b"]}
            continue
        k = prov + mun + dist + s
        a = sec.setdefault(k, {"c": 0, "v": 0, "n": 0, "b": 0, "m": 0, "x": 0, "p": collections.Counter()})
        v = rec["b"] + rec["nu"] + rec["cand"]
        a["c"] += rec["c"]; a["v"] += v; a["n"] += rec["nu"]; a["b"] += rec["b"]; a["m"] += 1
        a["x"] += int(v == 0 and rec["c"] > 0)
    cera_p = collections.defaultdict(collections.Counter)
    for x in F["10"]:
        prov, mun, cod, v = x[11:13], x[13:16], x[23:29], n(x[29:36])
        if mun == "999":
            if prov != "99" and x[9:11] != "99":
                cera_p[prov][cod] += v
            continue
        sec[prov + mun + x[16:18] + x[18:21]]["p"][cod] += v
    for p, cnt in cera_p.items():
        cera[p]["p"] = dict(cnt)

    usados = sorted({c for a in sec.values() for c in a["p"]} | {c for d in cera.values() for c in d.get("p", {})})
    cols = ["id", "c", "v", "n", "b", "m", "x"] + grupos + ["p"]
    filas = []
    for k in sorted(sec):
        a = sec[k]
        g = collections.Counter()
        for c, v in a["p"].items():
            g[cands[c]["g"]] += v
        filas.append([k, a["c"], a["v"], a["n"], a["b"], a["m"], a["x"]] + [g[x] for x in grupos] + [dict(sorted(a["p"].items()))])
    out = {
        "formato": 1, "eleccion": eleccion, "proceso": clave, "fecha": proc["fecha"],
        "fuente": "Ministerio del Interior, Infoelectoral (" + os.path.basename(zpath) + ")",
        "generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "grupos": [{"id": k, "nombre": l} for k, l in HIST_GROUPS],
        "candidaturas": {c: {"siglas": cands[c]["s"], "cabecera": cands[c]["cab"], "grupo": cands[c]["g"]} for c in usados},
        "columnas": cols, "filas": filas, "cera": dict(sorted(cera.items())),
        "nacional": R.datos["nacional"],
    }
    if eleccion == "municipales":
        conc = collections.defaultdict(dict)
        for x in F.get("06", []):
            e, cod = n(x[30:33]), x[16:22]
            if x[14:16] == "99" and e:
                conc[x[9:11] + x[11:14]][cod] = e
                out["candidaturas"].setdefault(cod, {"siglas": cands[cod]["s"], "cabecera": cands[cod]["cab"], "grupo": cands[cod]["g"]})
        out["concejales"] = dict(sorted(conc.items()))
    os.makedirs(SALIDA, exist_ok=True)
    with open(os.path.join(SALIDA, f"{eleccion}_{clave}.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    return (clave if eleccion == "congreso" else f"{eleccion}_{clave}"), R, len(filas)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("zips", nargs="+")
    ap.add_argument("--datos", default=os.environ.get("ESPACIAL_DATA_DIR", os.path.join(ROOT, ".espacial")))
    ap.add_argument("--forzar", action="store_true")
    a = ap.parse_args(argv)
    path = os.path.join(SALIDA, "revision.json")
    try:
        with open(path, encoding="utf-8") as f:
            rev = json.load(f)
    except (OSError, ValueError):
        rev = {"formato": 1, "elecciones": {}}
    for z in a.zips:
        clave, R, nsec = importar(z, a.datos if os.path.isdir(a.datos) else None, a.forzar)
        d = R.datos
        rev["elecciones"][clave] = {
            "eleccion": d["proceso"]["eleccion"], "titulo": d["proceso"]["titulo"], "fichero": os.path.basename(z), "fecha": d["proceso"]["fecha"], "mesas": d["mesas"], "secciones": nsec,
            "municipios": d["municipios"], "nacional": d["nacional"], "cera": d["cera"], "sin_cera": d["sin_cera"],
            "geografia": d.get("geografia"), "anomalias": d["anomalias"], "concejales": d.get("concejales"),
            "comprobaciones": R.checks, "revisado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        }
        ok = sum(c["ok"] for c in R.checks)
        print(f"{clave}: {nsec} secciones · {ok}/{len(R.checks)} comprobaciones correctas")
    # Congreso primero (claves AAAAMM), después cada tipo por fecha
    rev["elecciones"] = dict(sorted(rev["elecciones"].items(), key=lambda kv: (not kv[0][0].isdigit(), kv[0])))
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rev, f, ensure_ascii=False, indent=1)
    return 0


if __name__ == "__main__":
    sys.exit(main())
