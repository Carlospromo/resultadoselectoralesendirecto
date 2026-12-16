"""Exporta los resultados del análisis postelectoral para la web (fase 0).

Toma los ficheros intermedios que genera la cadena de tools/informe (ver pipeline.py) y los
reparte en dos destinos:

* **Público** (``elecciones/data/analisis/``, va al repositorio): agregados nacionales, por
  comunidad, provincia y capital, la matriz de transferencias agregada, los escenarios de escaños
  generales y un fichero por provincia con los resultados de cada sección censal. Es la misma
  información que el informe publica en sus capítulos 1 a 7 y 9.
* **Interno** (``INTERNAL_DATA_DIR``, fuera del repositorio, que es público): la estrategia del PP
  (secciones bisagra, frágiles, competencia con VOX, bastiones), las secciones prioritarias, las
  mesas a revisar, los escenarios de campaña y el análisis de Melilla.

Además escribe ``manifest.json`` con la fecha, el envío de datos, las sumas de comprobación de cada
fichero, las cifras de control del informe y una **conciliación** que explica, con números, cada
diferencia entre recuentos (mesas sin escrutar, secciones no comparables, secciones sin datos del
INE, definiciones distintas de «bisagra» y «frágil»). Si alguna comprobación falla, el proceso
termina con error y no escribe nada.

    python tools/informe/exportar.py --trabajo DIR --mesas DIR --totales tot26.json \
        [--publico elecciones/data/analisis] [--interno $INTERNAL_DATA_DIR]
"""

import argparse
import datetime as dt
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, ROOT)
from elecciones import mesas as mesas_mod  # noqa: E402
from elecciones.parties import group_of  # noqa: E402

FORMATO = 1
G = ["PP", "PSOE", "VOX", "SUMAR", "SALF", "NAC", "OTROS"]
NAC = {"ERC", "JUNTS", "BILDU", "PNV", "BNG", "CC", "ADELANTE"}
BLOC = {"PP": "DER", "VOX": "DER", "SALF": "DER", "PSOE": "IZQ", "SUMAR": "IZQ", "PODEMOS": "IZQ",
        "ERC": "NACI", "BILDU": "NACI", "BNG": "NACI", "ADELANTE": "NACI", "JUNTS": "NACD", "PNV": "NACD", "CC": "NACD"}
# Escenarios que dependen de la lista de secciones prioritarias: son plan de campaña, no análisis.
ESC_INTERNOS = {"campo", "defensa"}
# Bloques del análisis del PP que son estrategia (zona privada); el resto es perfil y va a la web.
PP_INTERNO = ("swing", "fragile", "vox_competition", "bastions", "flips_by_type")
COLUMNAS = (["id", "muni", "c", "v", "n", "b"] + G + ["cmp", "c23", "v23", "n23", "b23"] + [g + "23" for g in G]
            + ["w26", "w23", "dec", "typ", "urb", "pred", "res", "decp", "typ2"]
            + ["qedad", "q65", "qmen", "quni", "qhog", "qesp", "mx"])


def cargar(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def grp(g):
    out = {k: 0 for k in G}
    for k, v in g.items():
        out[k if k in G[:5] else "NAC" if k in NAC else "OTROS"] += v
    return out


def ganador(gg):
    return max(gg, key=gg.get)


def r1(x, nd=2):
    return None if x is None else round(x, nd)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 16), b""):
            h.update(b)
    return h.hexdigest()


def git_commit():
    try:
        return subprocess.run(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"], capture_output=True, text=True,
                              check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return None


# ───────────────────────── conciliación ─────────────────────────

def conciliar_mesas(mesas_dir, tot):
    """Mesas del envío frente a las que entran en el análisis (solo las escrutadas)."""
    total, censo, votantes, fuera = 0, 0, 0, []
    for n in range(1, 53):
        prov = "%02d" % n
        with open(os.path.join(mesas_dir, f"getEscrutinio_{prov}.csv"), encoding="utf-8") as f:
            for m in mesas_mod.parse_escrutinio(f.read()):
                total += 1
                censo += m["census"]
                votantes += m["voters"]
                if m["census_counted"] < m["census"]:
                    fuera.append({"prov": prov, "muni": m["muni"], "distrito": m["district"], "seccion": m["section"],
                                  "mesa": m["mesa"], "censo": m["census"], "censo_escrutado": m["census_counted"],
                                  "votantes": m["voters"]})
    return {
        "envio": {"mesas": tot["mesas"], "censo": tot["census"], "censo_escrutado": tot["censo_escrutado"],
                  "votantes": tot["total_voters"], "blancos": tot["blancos"], "nulos": tot["nulos"]},
        "ficheros": {"mesas": total, "censo": censo, "votantes": votantes},
        "sin_escrutar": fuera,
        "analizadas": {"mesas": total - len(fuera), "censo": censo - sum(m["censo"] for m in fuera)},
        "nota": "Las secciones solo suman mesas escrutadas; las que aún no lo están quedan fuera del análisis "
                "(la web en directo las muestra con cero votos).",
    }


def votos_oficiales(*registros):
    out = {}
    for r in registros:
        for p in r["parties"]:
            g = group_of(p["siglas"])
            out[g] = out.get(g, 0) + p["votes"]
    return out


def escanos_oficiales(tot):
    party, blocs = {}, {}
    for p in tot["parties"]:
        if p["seats"]:
            g = group_of(p["siglas"])
            party[g] = party.get(g, 0) + p["seats"]
            b = BLOC.get(g, "OTR")
            blocs[b] = blocs.get(b, 0) + p["seats"]
    return party, blocs


# ───────────────────────── exportación ─────────────────────────

def filas_provincia(secs, der):
    filas, munis, barrios = [], {}, {}
    for s in secs:
        d = der.get(s["id"], {})
        gg = grp(s["g"])
        p = s.get("p")
        valido = s["v"] - s["n"] > 0 and (p is None or p["v"] - p["n"] > 0)
        cmp_ = p is not None and valido
        pg = grp(p["g"]) if cmp_ else None
        munis[s["muni"]] = s["mname"]
        if s.get("barrio") or s.get("dist"):
            barrios[s["id"]] = [s.get("dist"), s.get("barrio")]
        filas.append([s["id"], s["muni"], s["c"], s["v"], s["n"], s["b"]] + [gg[g] for g in G]
                     + [1 if cmp_ else 0]
                     + ([p["c"], p["v"], p["n"], p["b"]] + [pg[g] for g in G] if cmp_ else [None] * (4 + len(G)))
                     + [ganador(gg) if s["v"] - s["n"] > 0 else None, ganador(pg) if cmp_ else None,
                        None if d.get("dec") is None else d["dec"] + 1, d.get("typ"), d.get("urb"),
                        r1(d.get("pred"), 1), r1(d.get("res"), 1),
                        None if d.get("decp") is None else d["decp"] + 1, d.get("typ2")]
                     + [d.get(c) for c in ("qedad", "q65", "qmen", "quni", "qhog", "qesp", "mx")])
    return filas, munis, barrios


def construir(trabajo, mesas_dir, totales):
    """Devuelve (publico, interno, manifest) en memoria, sin escribir nada."""
    D = cargar(os.path.join(trabajo, "secciones.json"))
    A = cargar(os.path.join(trabajo, "analisis.json"))
    DER = cargar(os.path.join(trabajo, "analisis_secciones.json"))
    TR = cargar(os.path.join(trabajo, "transferencias.json"))
    ESC = cargar(os.path.join(trabajo, "escenarios.json"))
    PRI = cargar(os.path.join(trabajo, "prioritarias.json"))
    ATI = cargar(os.path.join(trabajo, "atipicas.json"))
    mel_path = os.path.join(trabajo, "melilla.json")
    MEL = cargar(mel_path) if os.path.exists(mel_path) else None
    TOTS = cargar(totales)
    TO = next(r for r in TOTS if r["type"] == "TO")
    meta = D["meta"]
    S = D["sections"]

    pub, intl = {}, {}

    # ── nacional ──
    nac = {k: v for k, v in A.items() if k not in ("meta", "ccaa", "prov", "capitals", "pp")}
    nac["pp"] = {k: v for k, v in A["pp"].items() if k not in PP_INTERNO}
    nac["stats"] = meta["stats"]
    pub["nacional.json"] = nac

    # ── territorios ──
    pub["territorios.json"] = {
        "provincias": meta["provinces"], "ccaa_de_provincia": meta["ccaa"], "capitales": meta["capitals"],
        "ccaa": A["ccaa"], "prov": A["prov"], "capitales_datos": A["capitals"],
    }

    # ── transferencias (solo agregados: la matriz por sección es la base de la lista priorizada) ──
    gr = TR["groups"]
    pub["transferencias.json"] = {
        "orig": TR["orig"], "dest": TR["dest"], "nacional": gr["nat"]["ES"], "ccaa": gr["ccaa"],
        "decil": gr.get("dec", {}), "tipo": gr.get("typ", {}), "urb": gr.get("urb", {}),
        "prov": TR["prov"], "incertidumbre": TR["uncertainty"], "error_nacional": TR["hete_nat"],
        "n_secciones": len(TR["sections"]),
    }

    # ── escenarios ──
    pub["escenarios.json"] = {
        "base": ESC["base"], "names": ESC["names"], "swing": ESC["swing"], "swing_threshold": ESC["swing_threshold"],
        "scen": [s for s in ESC["scen"] if s["key"] not in ESC_INTERNOS],
    }
    intl["escenarios_campana.json"] = {
        "scen": [s for s in ESC["scen"] if s["key"] in ESC_INTERNOS], "prov": ESC["prov"], "pot": ESC["pot"],
        **{k: v for k, v in ESC.items() if k.startswith("curve_")},
    }

    # ── secciones por provincia ──
    byp = {}
    for s in S:
        byp.setdefault(s["prov"], []).append(s)
    for prov, secs in sorted(byp.items()):
        filas, munis, barrios = filas_provincia(sorted(secs, key=lambda s: s["id"]), DER)
        pub[f"secciones/{prov}.json"] = {"formato": FORMATO, "prov": prov, "nombre": meta["provinces"][prov],
                                        "columnas": COLUMNAS, "municipios": munis, "barrios": barrios, "filas": filas}

    # ── interno ──
    intl["pp_estrategia.json"] = {k: A["pp"][k] for k in PP_INTERNO}
    keep = [r for r in PRI["rows"] if r.get("tier") or r["swing"] or r["fragile"] or r["review"]]
    intl["prioritarias.json"] = {**{k: v for k, v in PRI.items() if k != "rows"}, "rows": keep,
                                 "n_rows_total": len(PRI["rows"])}
    intl["atipicas.json"] = ATI
    if MEL is not None:
        intl["melilla.json"] = MEL

    # ── conciliación y cifras de control ──
    conc, ctrl = {}, {}
    conc["mesas"] = conciliar_mesas(mesas_dir, TO)

    sin_validos = [s["id"] for s in S if "p" in s and (s["p"]["v"] - s["p"]["n"] <= 0 or s["v"] - s["n"] <= 0)]
    con23 = sum(1 for s in S if "p" in s)
    sin_renta = [k for k, v in DER.items() if v.get("dec") is None]
    conc["secciones"] = {
        "total": len(S),
        "con_2023_comparable": con23,
        "sin_votos_validos": sin_validos,
        "comparables": con23 - len(sin_validos),
        "codigo_2023_censo_inestable": meta["stats"]["prev_only"],
        "sin_seccion_2023": len(S) - con23 - meta["stats"]["prev_only"],
        "sin_renta_ine": len(sin_renta),
        "con_renta_ine": len(S) - len(sin_renta),
        "censo": meta["stats"]["census"],
        "censo_comparable": A["nat"]["cmp"]["census"],
        "nota": "Comparable: mismo código que en julio de 2023 y censo entre −15 % y +20 % (ine.STABLE_RATIO). "
                "Las secciones sin votos válidos en algún año salen de las comparaciones. Sin renta del INE "
                "no hay decil ni tipo de sección.",
    }

    PR = [r for r in TOTS if r["type"] == "PR"]
    of = votos_oficiales(*PR)          # las 52 circunscripciones, que es lo que reparte escaños
    of_to = votos_oficiales(TO)        # total nacional del envío
    sec_v = {}
    for s in S:
        for k, v in s["g"].items():
            sec_v[k] = sec_v.get(k, 0) + v
    conc["votos"] = {
        "oficial": of, "secciones": sec_v,
        "diferencia": {k: sec_v.get(k, 0) - of.get(k, 0) for k in sorted(set(of) | set(sec_v)) if sec_v.get(k, 0) != of.get(k, 0)},
        "votantes": [sum(s["v"] for s in S), TO["total_voters"]], "blancos": [sum(s["b"] for s in S), TO["blancos"]],
        "nulos": [sum(s["n"] for s in S), TO["nulos"]],
        "total_nacional_envio": {k: of_to.get(k, 0) - of.get(k, 0) for k in sorted(set(of) | set(of_to))
                                 if of_to.get(k, 0) != of.get(k, 0)},
        "nota": "PP incluye UPN-PP y SUMAR las candidaturas del espacio (parties.group_of), igual que el informe. "
                "Se compara con la suma de las 52 circunscripciones. «total_nacional_envio» recoge las diferencias del "
                "total nacional del envío, que agrupa algunas candidaturas locales con la candidatura nacional de igual "
                "código de cabecera (en el 29N, los 220 votos de PAZ, CASA Y TRABAJO en Ceuta aparecen dentro de PODEMOS).",
    }
    of_party, of_blocs = escanos_oficiales(TO)
    conc["escanos"] = {"oficial": of_party, "modelo": ESC["base"]["party"], "oficial_bloques": of_blocs,
                       "modelo_bloques": {k: v for k, v in ESC["base"]["blocs"].items() if v}}

    pp = A["pp"]
    sw_typ = sum(pp["swing"]["by_type"].values())
    fl = A["nat"]["flips"]
    to_pp = sum(v for k, v in fl.items() if k.endswith(">PP"))
    from_pp = sum(v for k, v in fl.items() if k.startswith("PP>"))
    ft = pp["flips_by_type"]
    conc["definiciones"] = {
        "bisagra": {"analisis": pp["swing"]["n"], "lista_priorizada": sum(1 for r in PRI["rows"] if r["swing"]),
                    "con_tipo": sw_typ, "sin_tipo": pp["swing"]["n"] - sw_typ,
                    "nota": "Análisis del PP: nacionalistas agrupados y sin «otros» en cabeza. Lista priorizada: "
                            "cada partido por separado. Sin tipo: secciones sin renta del INE."},
        "fragiles": {"analisis": pp["fragile"]["n"], "lista_priorizada": sum(1 for r in PRI["rows"] if r["fragile"]),
                     "nota": "Misma diferencia de agrupación que en las bisagra; el escenario «defensa» usa la lista priorizada."},
        "vuelcos": {"gana": to_pp, "pierde": from_pp,
                    "gana_con_tipo": sum(v["to"] for v in ft.values()), "pierde_con_tipo": sum(v["from"] for v in ft.values()),
                    "identidad": [A["nat"]["first26cmp"]["PP"] - A["nat"]["first23"]["PP"], to_pp - from_pp]},
    }

    nat = gr["nat"]["ES"]
    o, k = TR["orig"].index, TR["dest"].index
    ret = nat[o("PP")][k("PP")] / sum(nat[o("PP")]) * 100
    base = ESC["base"]
    ctrl.update({
        "escanos_pp": base["party"]["PP"], "escanos_psoe": base["party"]["PSOE"], "escanos_vox": base["party"]["VOX"],
        "escanos_derecha": base["blocs"]["DER"], "escanos_total": sum(base["party"].values()),
        "votos_pp": A["nat"]["all"]["votes"]["PP"], "pct_pp": round(A["nat"]["all"]["sh"]["PP"], 2),
        "participacion": round(A["nat"]["all"]["part"], 2),
        "secciones": len(S), "secciones_comparables": A["nat"]["n_cmp"],
        "pct_censo_comparable": round(A["nat"]["cmp"]["census"] / A["nat"]["all"]["census"] * 100, 1),
        "retencion_pp": round(ret, 1),
        "pp_primera_2026": A["nat"]["first26cmp"]["PP"], "pp_primera_2023": A["nat"]["first23"]["PP"],
        "pp_gana_secciones": to_pp, "pp_pierde_secciones": from_pp,
        "mesas_analizadas": conc["mesas"]["analizadas"]["mesas"],
    })
    ctrl_int = {
        "bisagra": pp["swing"]["n"], "bisagra_votos": pp["swing"]["votes_needed"], "fragiles": pp["fragile"]["n"],
        "prioridad_a": sum(1 for r in PRI["rows"] if r.get("tier") == "A"),
        "prioridad_b": sum(1 for r in PRI["rows"] if r.get("tier") == "B"),
        "votos_potenciales_a": round(PRI["totals"]["pot_A"]), "votos_potenciales_ab": round(PRI["totals"]["pot_AB"]),
        "avisos_mesa": len(ATI["flags"]), "casos_mesa": len(ATI["cases"]),
    }

    checks = comprobar(pub, intl, conc, ctrl, A, TR)
    manifest = {
        "formato": FORMATO, "generado": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat(),
        "envio": TO.get("timestamp"), "codigo": git_commit(),
        "cifras_control": ctrl, "conciliacion": conc, "comprobaciones": checks,
    }
    manifest_int = {"formato": FORMATO, "generado": manifest["generado"], "envio": manifest["envio"],
                    "cifras_control": ctrl_int}
    return pub, intl, manifest, manifest_int


def comprobar(pub, intl, conc, ctrl, A, TR):
    """Comprobaciones que deben cumplirse para publicar. Devuelve [{nombre, ok, detalle}]."""
    out = []

    def chk(nombre, ok, detalle=""):
        out.append({"nombre": nombre, "ok": bool(ok), "detalle": detalle})

    m = conc["mesas"]
    chk("mesas: fichero = envío", m["ficheros"]["mesas"] == m["envio"]["mesas"], f"{m['ficheros']['mesas']} / {m['envio']['mesas']}")
    chk("censo escrutado = censo de las mesas analizadas", m["analizadas"]["censo"] == m["envio"]["censo_escrutado"],
        f"{m['analizadas']['censo']} / {m['envio']['censo_escrutado']}")
    s = conc["secciones"]
    chk("censo de secciones = censo escrutado", s["censo"] == m["envio"]["censo_escrutado"])
    chk("comparables = con 2023 − sin votos válidos", s["comparables"] == ctrl["secciones_comparables"])
    v = conc["votos"]
    chk("votos por candidatura = envío", not v["diferencia"], json.dumps(v["diferencia"]))
    for k in ("votantes", "blancos", "nulos"):
        chk(f"{k} = envío", v[k][0] == v[k][1], f"{v[k][0]} / {v[k][1]}")
    e = conc["escanos"]
    chk("escaños del modelo D'Hondt = oficiales", e["oficial"] == e["modelo"], json.dumps([e["oficial"], e["modelo"]]))
    chk("escaños suman 350", ctrl["escanos_total"] == 350)
    vu = conc["definiciones"]["vuelcos"]
    chk("primeras 2026 − 2023 = ganadas − perdidas", vu["identidad"][0] == vu["identidad"][1], str(vu["identidad"]))
    # secciones públicas: sumas por provincia = nacional
    tot_c = tot_v = n = ncmp = 0
    votes = {g: 0 for g in G}
    ci = {c: i for i, c in enumerate(COLUMNAS)}
    cuadre = 0
    for name, f in pub.items():
        if not name.startswith("secciones/"):
            continue
        for r in f["filas"]:
            n += 1
            tot_c += r[ci["c"]]
            tot_v += r[ci["v"]]
            ncmp += r[ci["cmp"]]
            for g in G:
                votes[g] += r[ci[g]]
            if sum(r[ci[g]] for g in G) + r[ci["b"]] != r[ci["v"]] - r[ci["n"]]:
                cuadre += 1
    chk("secciones exportadas = total", n == conc["secciones"]["total"], f"{n}")
    chk("censo exportado = nacional", tot_c == A["nat"]["all"]["census"])
    chk("votos exportados = nacional", votes == A["nat"]["all"]["votes"])
    chk("comparables exportadas = nacional", ncmp == A["nat"]["n_cmp"], f"{ncmp}")
    chk("en cada sección: candidaturas + blancos = votantes − nulos", cuadre == 0, f"{cuadre} secciones no cuadran")
    # transferencias: cada fila de la matriz provincial suma 1 y la nacional suma lo de las provincias
    bad = [p for p, x in TR["prov"].items() if any(abs(sum(row) - 1) > 1e-3 for row in x["P"] if sum(row) > 0)]
    chk("transferencias: filas provinciales suman 100 %", not bad, ",".join(bad))
    natM = pub["transferencias.json"]["nacional"]
    sumM = [[sum(x["M"][i][j] for x in TR["prov"].values()) for j in range(len(natM[0]))] for i in range(len(natM))]
    dif = max(abs(a - b) for ra, rb in zip(natM, sumM) for a, b in zip(ra, rb))
    chk("transferencias: nacional = suma provincial", dif <= len(TR["prov"]), f"máx. diferencia {dif:.0f} (redondeo)")
    pt = sum(pub["territorios.json"]["prov"][p]["census"] for p in pub["territorios.json"]["prov"])
    chk("censo provincial = nacional", pt == A["nat"]["all"]["census"], f"{pt}")
    # que nada interno se cuele en lo público
    txt = json.dumps({k: v for k, v in pub.items() if not k.startswith("secciones/")})
    chk("sin bloques internos en lo público", not any(f'"{k}"' in txt for k in ("fragile", "vox_competition", "bastions", "pot_AB", "tier")))
    return out


def escribir(destino, ficheros, extra=None):
    """Escribe en un directorio temporal y lo cambia por el definitivo (sin estados a medias)."""
    os.makedirs(os.path.dirname(os.path.abspath(destino)) or ".", exist_ok=True)
    tmp = tempfile.mkdtemp(prefix=".exp-", dir=os.path.dirname(os.path.abspath(destino)))
    index = {}
    for name, data in sorted(ficheros.items()):
        p = os.path.join(tmp, name)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
        index[name] = {"bytes": os.path.getsize(p), "sha256": sha256(p)}
    if extra is not None:
        extra["ficheros"] = index
        with open(os.path.join(tmp, "manifest.json"), "w", encoding="utf-8") as f:
            json.dump(extra, f, ensure_ascii=False, indent=1)
    if os.path.isdir(destino):
        old = destino + ".old"
        if os.path.exists(old):
            shutil.rmtree(old)
        os.rename(destino, old)
        os.rename(tmp, destino)
        shutil.rmtree(old)
    else:
        os.rename(tmp, destino)
    return index


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--trabajo", required=True, help="directorio con secciones.json, analisis.json, …")
    ap.add_argument("--mesas", required=True, help="directorio con getEscrutinio_XX.csv")
    ap.add_argument("--totales", required=True, help="totales del envío (JSON de getEscrutinioTotales)")
    ap.add_argument("--publico", default=os.path.join(ROOT, "elecciones", "data", "analisis"))
    ap.add_argument("--interno", default=os.getenv("INTERNAL_DATA_DIR") or os.path.join(ROOT, ".interno"))
    ap.add_argument("--forzar", action="store_true", help="escribe aunque falle alguna comprobación")
    a = ap.parse_args(argv)
    pub, intl, manifest, manifest_int = construir(a.trabajo, a.mesas, a.totales)
    fallos = [c for c in manifest["comprobaciones"] if not c["ok"]]
    for c in manifest["comprobaciones"]:
        print(("  ok  " if c["ok"] else "FALLO ") + c["nombre"] + (f" · {c['detalle']}" if c["detalle"] else ""))
    if fallos and not a.forzar:
        print(f"{len(fallos)} comprobaciones fallan: no se escribe nada.", file=sys.stderr)
        return 1
    escribir(a.publico, pub, manifest)
    escribir(a.interno, intl, manifest_int)
    print("público:", a.publico, f"({len(pub)} ficheros)")
    print("interno:", a.interno, f"({len(intl)} ficheros)")
    for k, v in {**manifest["cifras_control"], **manifest_int["cifras_control"]}.items():
        print(f"  {k}: {v}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
