"""Revisión técnica de un ZIP de resultados por mesa de Infoelectoral (Ministerio del Interior).

Tipos admitidos (primeros dos dígitos del nombre de los ficheros): 02 Congreso, 04 municipales y
07 Parlamento Europeo. Las autonómicas no las publica Infoelectoral: cada comunidad tiene su formato.

    python tools/mesas/validar_infoelectoral.py ZIP [ZIP ...] [--informe salida.json] [--datos .espacial]

Comprueba, con el formato de FICHEROS.doc (posiciones fijas, ISO-8859-1):

1. Estructura: ficheros presentes según el fichero de control (01), tipo de elección y fecha (02),
   longitud de los registros, campos numéricos, claves de mesa duplicadas, mesas del fichero 10 sin
   datos comunes en el 09 y códigos de candidatura que no están en el 03.
2. Aritmética de cada mesa: suma de votos de las candidaturas (10) = «votos a candidaturas» (09),
   votantes ≤ censo, avances de participación crecientes.
3. Agregación: mesas → municipio (05 y 06), municipios + CERA → provincia (07 y 08) y provincias →
   total nacional (07 y 08), en censo, mesas, blancos, nulos, votos a candidaturas y votos de cada
   candidatura.
4. Escaños, según el tipo:
   - Congreso: D'Hondt con la barrera del 3 % por provincia (votos y escaños del 08) y 350 en total;
   - Parlamento Europeo: circunscripción única, D'Hondt sin barrera con el total nacional del 08;
   - municipales: concejales del 06 por municipio; D'Hondt con barrera del 5 % donde se reparten 7 o
     más (en los de 3 y 5 concejales hay listas abiertas). Es aviso, no fallo grave: los empates se
     resuelven por sorteo y el fichero no lo recoge.
5. Geografía (si hay cartografía normalizada en --datos): secciones de las mesas que existen en el
   seccionado del INE del mismo año.

No modifica nada. Devuelve 1 si alguna comprobación de estructura, aritmética, agregación o escaños falla.
"""

import argparse
import collections
import json
import os
import sys
import zipfile

TIPOS = {"01", "02", "03", "04", "05", "06", "07", "08", "09", "10"}

# perfil de cada tipo de elección: nombre de los ficheros de salida, título y reparto de escaños
PERFILES = {
    "02": {"eleccion": "congreso", "titulo": "Congreso", "circunscripcion": "provincia", "barrera": 3.0},
    "04": {"eleccion": "municipales", "titulo": "Municipales", "circunscripcion": "municipio", "barrera": 5.0},
    "07": {"eleccion": "europeas", "titulo": "Parlamento Europeo", "circunscripcion": "nacional", "barrera": 0.0},
}


def n(s):
    s = s.strip()
    return int(s) if s.isdigit() else None


class Revision:
    def __init__(self, nombre):
        self.nombre, self.checks, self.datos = nombre, [], {}

    def chk(self, nombre, ok, detalle="", grave=True):
        self.checks.append({"nombre": nombre, "ok": bool(ok), "detalle": detalle, "grave": grave})


def leer(zpath):
    with zipfile.ZipFile(zpath) as z:
        if z.testzip() is not None:
            raise ValueError("ZIP dañado")
        dats = {os.path.basename(x)[:2]: x for x in z.namelist() if x.upper().endswith(".DAT")}
        F = collections.defaultdict(list)
        F.update({t: z.read(f).decode("latin-1").splitlines() for t, f in dats.items()})
        return F, \
            {t: os.path.basename(f) for t, f in dats.items()}


def dhondt(votos, escanos):
    cocientes = sorted(((v / d, v, c) for c, v in votos.items() for d in range(1, escanos + 1)), reverse=True)
    out = collections.Counter(c for _, _, c in cocientes[:escanos])
    return dict(out)


def revisar(zpath, datos_dir=None):
    F, nombres = leer(zpath)
    R = Revision(os.path.basename(zpath))
    tipo_aamm = {nombres[t][2:8] for t in nombres}
    R.chk("Todos los ficheros son del mismo proceso", len(tipo_aamm) == 1, ", ".join(sorted(tipo_aamm)))
    proc = next(iter(tipo_aamm))
    R.chk("Tipo de elección admitido (02 Congreso, 04 municipales, 07 Parlamento Europeo)", proc[:2] in PERFILES, proc)
    if proc[:2] not in PERFILES:
        return R
    perfil = PERFILES[proc[:2]]
    anio, mes = 2000 + int(proc[2:4]), int(proc[4:6])
    R.datos["proceso"] = {"anio": anio, "mes": mes, "tipo": proc[:2], **perfil}

    # 1 · estructura
    ctl = F["01"][0]
    esperados = {f"{i:02d}" for i in range(2, 11) if ctl[i + 8] == "1"} | {"01"}
    R.chk("Ficheros presentes según el fichero de control (01)", esperados <= set(F), f"faltan {sorted(esperados - set(F))}")
    idn = F["02"][0]
    fecha = f"{idn[16:20]}-{idn[14:16]}-{idn[12:14]}"
    R.datos["proceso"].update({"fecha": fecha, "apertura": idn[20:25], "cierre": idn[25:30],
                               "avance1": idn[30:35], "avance2": idn[35:40]})
    R.chk("Fecha del proceso coherente con el nombre de los ficheros", int(idn[16:20]) == anio and int(idn[14:16]) == mes, fecha)
    largos = {"03": 232, "05": 233, "06": 33, "07": 172, "08": 33, "09": 101, "10": 36}
    for t, L in largos.items():
        mal = sum(1 for x in F[t] if len(x.rstrip("\r")) < L)
        R.chk(f"Fichero {t}: registros con la longitud del formato", mal == 0, f"{mal} de {len(F[t])} más cortos de {L}")
        tipo = sum(1 for x in F[t] if x[:8] != proc[:2] + str(anio) + f"{mes:02d}")
        R.chk(f"Fichero {t}: tipo de elección y fecha en cada registro", tipo == 0, f"{tipo} distintos")

    cands = {x[8:14]: {"siglas": x[14:64].strip(), "nombre": x[64:214].strip(), "cab_nac": x[226:232]} for x in F["03"]}
    R.datos["candidaturas"] = len(cands)

    # 09 · mesas (y CERA)
    mesas, cera, cera_tot, num_mal = {}, {}, [], 0
    dup = 0
    for x in F["09"]:
        ca, prov, mun, dist, sec, mesa = x[9:11], x[11:13], x[13:16], x[16:18], x[18:22], x[22]
        vals = [n(x[a:b]) for a, b in ((23, 30), (30, 37), (37, 44), (44, 51), (51, 58), (58, 65), (65, 72), (72, 79), (79, 86))]
        if None in vals:
            num_mal += 1
            continue
        rec = dict(zip(("censo_ine", "censo", "cere", "vot_cere", "av1", "av2", "blancos", "nulos", "cand"), vals))
        rec["oficial"] = x[100:101]
        if mun == "999":
            if prov == "99" or ca == "99":
                cera_tot.append((ca, prov, rec))
            else:
                cera.setdefault(prov, []).append(rec)
            continue
        k = (prov, mun, dist, sec, mesa)
        if k in mesas:
            dup += 1
        mesas[k] = rec
    R.chk("Fichero 09: campos numéricos válidos", num_mal == 0, f"{num_mal} registros")
    R.chk("Fichero 09: sin mesas duplicadas", dup == 0, f"{dup} claves repetidas")
    R.datos["mesas"] = len(mesas)
    R.datos["registros_cera"] = sum(len(v) for v in cera.values())

    # 10 · votos por mesa
    vm, vcera, sin_09, cod_mal, num10 = collections.defaultdict(dict), collections.defaultdict(collections.Counter), 0, set(), 0
    for x in F["10"]:
        prov, mun, dist, sec, mesa, cod, v = x[11:13], x[13:16], x[16:18], x[18:22], x[22], x[23:29], n(x[29:36])
        if v is None:
            num10 += 1
            continue
        if cod not in cands:
            cod_mal.add(cod)
        if mun == "999":
            if prov != "99" and x[9:11] != "99":
                vcera[prov][cod] += v
            continue
        k = (prov, mun, dist, sec, mesa)
        if k not in mesas:
            sin_09 += 1
        if cod in vm[k]:
            dup += 1
        vm[k][cod] = vm[k].get(cod, 0) + v
    R.chk("Fichero 10: campos numéricos válidos", num10 == 0, f"{num10} registros")
    R.chk("Fichero 10: todas las mesas tienen datos comunes en el 09", sin_09 == 0, f"{sin_09} registros")
    R.chk("Ficheros 06/08/10: códigos de candidatura definidos en el 03", not cod_mal, f"{sorted(cod_mal)[:10]}")

    # 2 · aritmética de mesa
    descuadre = [k for k, m in mesas.items() if sum(vm.get(k, {}).values()) != m["cand"]]
    R.chk("Cada mesa: suma de candidaturas (10) = votos a candidaturas (09)", not descuadre,
          f"{len(descuadre)} mesas, p. ej. {['-'.join(k) for k in descuadre[:5]]}")
    for m in mesas.values():
        m["votantes"] = m["blancos"] + m["nulos"] + m["cand"]
    exceso = [(k, m) for k, m in mesas.items() if m["votantes"] > m["censo"]]
    R.chk("Cada mesa: votantes ≤ censo de escrutinio", not exceso,
          f"{len(exceso)} mesas, p. ej. {[('-'.join(k), m['votantes'], m['censo']) for k, m in exceso[:5]]}", grave=False)
    avmal = [k for k, m in mesas.items() if m["av1"] > m["av2"] or m["av2"] > m["votantes"]]
    R.chk("Cada mesa: avances crecientes (avance 1 ≤ avance 2 ≤ votantes)", not avmal,
          f"{len(avmal)} mesas ({len(avmal) / max(1, len(mesas)) * 100:.2f} %), p. ej. {['-'.join(k) for k in avmal[:5]]}", grave=False)
    cero = [k for k, m in mesas.items() if m["votantes"] == 0]
    R.chk("Mesas sin votantes", not cero, f"{len(cero)}: {['-'.join(k) for k in cero[:10]]}", grave=False)
    # dos mesas del mismo municipio con votos idénticos (blancos, nulos y cada candidatura) y más de 50
    # votantes: posible acta cargada dos veces. Es un punto de control, no una prueba de error.
    firmas = collections.defaultdict(list)
    for k, m in mesas.items():
        if m["votantes"] > 50:
            firmas[(k[0], k[1], m["blancos"], m["nulos"], tuple(sorted(vm.get(k, {}).items())))].append(k)
    gemelas = [v for v in firmas.values() if len(v) > 1]
    R.datos["mesas_identicas"] = [["-".join(x) for x in v] for v in gemelas]
    R.chk("Mesas del mismo municipio con resultados idénticos (posible acta duplicada)", not gemelas,
          f"{len(gemelas)} grupos: {R.datos['mesas_identicas'][:5]}", grave=False)
    noofi = sum(1 for m in mesas.values() if m["oficial"] not in ("S",))
    R.datos["mesas_no_oficiales"] = noofi

    # 3 · agregación: mesas → municipio
    mun05 = {}
    for x in F["05"]:
        if x[16:18] != "99":
            continue
        k = (x[11:13], x[13:16])
        mun05[k] = {"mesas": n(x[136:141]), "censo_ine": n(x[141:149]), "censo": n(x[149:157]), "av1": n(x[173:181]),
                    "av2": n(x[181:189]), "blancos": n(x[189:197]), "nulos": n(x[197:205]), "cand": n(x[205:213]),
                    "nombre": x[18:118].strip(), "oficial": x[232:233]}
    agg = collections.defaultdict(lambda: collections.Counter())
    aggv = collections.defaultdict(collections.Counter)
    for k, m in mesas.items():
        a = agg[(k[0], k[1])]
        a["mesas"] += 1
        for f in ("censo_ine", "censo", "av1", "av2", "blancos", "nulos", "cand"):
            a[f] += m[f]
        for c, v in vm.get(k, {}).items():
            aggv[(k[0], k[1])][c] += v
    campos = ("mesas", "censo_ine", "censo", "blancos", "nulos", "cand")
    mal_mun = {f: [k for k in mun05 if agg[k][f] != mun05[k][f]] for f in campos}
    R.chk("Municipios: mesas del 09 = municipios del 05", set(agg) == set(mun05),
          f"solo en mesas {sorted(set(agg) - set(mun05))[:5]}, solo en 05 {sorted(set(mun05) - set(agg))[:5]}")
    for f in campos:
        dif = sum(agg[k][f] - mun05[k][f] for k in mal_mun[f])
        R.chk(f"Municipios: suma de mesas = 05 en «{f}»", not mal_mun[f],
              f"{len(mal_mun[f])} municipios, diferencia total {dif:+,}, p. ej. "
              f"{[(''.join(k), agg[k][f], mun05[k][f]) for k in mal_mun[f][:5]]}",
              grave=f != "censo")   # el censo de mesa y el municipal difieren levemente; los votos no
    mun06, conc06 = collections.defaultdict(collections.Counter), collections.defaultdict(collections.Counter)
    for x in F["06"]:
        if x[14:16] == "99":
            mun06[(x[9:11], x[11:14])][x[16:22]] += n(x[22:30]) or 0
            conc06[(x[9:11], x[11:14])][x[16:22]] += n(x[30:33]) or 0
    malv = [k for k in mun06 if +mun06[k] != +aggv[k]]
    R.chk("Municipios: votos de cada candidatura (suma de mesas = 06)", not malv,
          f"{len(malv)} municipios, p. ej. {[''.join(k) for k in malv[:5]]}")

    # mesas → municipio → provincia (+ CERA) y nacional
    p07, nac07 = {}, None
    for x in F["07"]:
        rec = {"mesas": n(x[72:77]), "censo_ine": n(x[77:85]), "censo": n(x[85:93]), "blancos": n(x[125:133]),
               "nulos": n(x[133:141]), "cand": n(x[141:149]), "escanos": n(x[149:155]), "nombre": x[14:64].strip(),
               "av1": n(x[109:117]), "av2": n(x[117:125]), "oficial": x[171:172]}
        if x[9:11] == "99" and x[11:13] == "99":
            nac07 = rec
        elif x[11:13] != "99" and x[13] == "9":
            p07[x[11:13]] = rec
    p08, nac08, esc08 = collections.defaultdict(collections.Counter), collections.Counter(), collections.defaultdict(dict)
    escnac = collections.Counter()
    for x in F["08"]:
        cod, v, e = x[14:20], n(x[20:28]) or 0, n(x[28:33]) or 0
        if x[9:11] == "99" and x[11:13] == "99":
            nac08[cod] += v
            escnac[cod] += e
        elif x[11:13] != "99" and x[13] == "9":
            p08[x[11:13]][cod] += v
            if e:
                esc08[x[11:13]][cod] = e
    R.chk("52 provincias en el 07", len(p07) == 52, str(len(p07)), grave=perfil["eleccion"] == "congreso")
    aggp = collections.defaultdict(collections.Counter)
    aggpv = collections.defaultdict(collections.Counter)
    for (prov, mun), a in agg.items():
        aggp[prov].update(a)
        aggpv[prov].update(aggv[(prov, mun)])
    for prov, recs in cera.items():
        for r in recs:
            for f in ("censo", "blancos", "nulos", "cand"):
                aggp[prov][f] += r[f]
        aggpv[prov].update(vcera[prov])
    for f in ("censo", "blancos", "nulos", "cand"):
        mal = [p for p in p07 if aggp[p][f] != p07[p][f]]
        dif = sum(aggp[p][f] - p07[p][f] for p in mal)
        R.chk(f"Provincias: mesas + CERA = 07 en «{f}»", not mal,
              f"{len(mal)} provincias, diferencia total {dif:+,}: {[(p, aggp[p][f], p07[p][f]) for p in mal[:6]]}",
              grave=f != "censo")
    mal = [p for p in p07 if aggp[p]["mesas"] != p07[p]["mesas"]]
    R.chk("Provincias: número de mesas = 07", not mal, f"{[(p, aggp[p]['mesas'], p07[p]['mesas']) for p in mal[:5]]}", grave=False)
    malv = [p for p in p08 if +aggpv[p] != +p08[p]]
    R.chk("Provincias: votos de cada candidatura (mesas + CERA = 08)", not malv, f"{malv[:5]}")
    if nac07:
        for f in ("censo", "blancos", "nulos", "cand"):
            s = sum(p07[p][f] for p in p07)
            R.chk(f"Total nacional: suma de provincias = 07 en «{f}»", s == nac07[f], f"{s} / {nac07[f]}")
        # en el total nacional, Interior acumula cada candidatura en su cabecera nacional (03, pos. 227-232)
        cab = lambda c: cands[c]["cab_nac"] if c in cands and cands[c]["cab_nac"].strip("0") else c  # noqa: E731
        tot, nac = collections.Counter(), collections.Counter()
        for p in p08:
            for c, v in p08[p].items():
                tot[cab(c)] += v
        for c, v in nac08.items():
            nac[cab(c)] += v
        mal = {c: (tot[c], nac[c]) for c in set(tot) | set(nac) if tot[c] != nac[c]}
        R.chk("Total nacional: votos de cada partido (por cabecera) = suma de provincias (08)", not mal,
              f"{len(mal)} partidos: {[(cands.get(c, {}).get('siglas', c), a, b) for c, (a, b) in list(mal.items())[:5]]}")

    # 4 · escaños
    cab_siglas = lambda c: cands.get(cands[c]["cab_nac"], cands[c])["siglas"] if c in cands else c  # noqa: E731
    porpartido = collections.Counter()
    if perfil["eleccion"] == "congreso":
        mal_esc, total_esc = [], 0
        for p, rec in p07.items():
            validos = rec["blancos"] + rec["cand"]
            ok = {c: v for c, v in p08[p].items() if v >= 0.03 * validos}
            calc = dhondt(ok, rec["escanos"])
            total_esc += rec["escanos"]
            if calc != esc08[p]:
                mal_esc.append((p, calc, esc08[p]))
        R.chk("Escaños: D'Hondt con barrera del 3 % reproduce los del 08 en las 52 provincias", not mal_esc, f"{mal_esc[:3]}")
        R.chk("Escaños: 350 en total", total_esc == 350, str(total_esc))
        for p in esc08:
            for c, e in esc08[p].items():
                porpartido[cab_siglas(c)] += e
    elif perfil["eleccion"] == "europeas":
        total_esc = (nac07 or {}).get("escanos") or 0
        calc = dhondt({c: v for c, v in nac08.items() if v > 0}, total_esc) if total_esc else {}
        R.chk("Escaños: hay escaños en el total nacional del 07", total_esc > 0, str(total_esc))
        R.chk("Escaños: D'Hondt nacional sin barrera reproduce los del 08", calc == {c: e for c, e in escnac.items() if e},
              f"calculados {sorted(calc.items())[:6]} · fichero {sorted((c, e) for c, e in escnac.items() if e)[:6]}")
        R.chk("Escaños: suma del 08 = total del 07", sum(escnac.values()) == total_esc, f"{sum(escnac.values())} / {total_esc}")
        for c, e in escnac.items():
            if e:
                porpartido[cab_siglas(c)] += e
    else:  # municipales
        revisados, mal_esc, sin_conc = 0, [], []
        for k, rec in mun05.items():
            conc = sum(conc06[k].values())
            if not conc:
                sin_conc.append("".join(k))
                continue
            if conc < 7:   # listas abiertas (art. 184 LOREG): no hay D'Hondt
                continue
            validos = rec["blancos"] + rec["cand"]
            ok = {c: v for c, v in mun06[k].items() if v > 0 and v >= perfil["barrera"] / 100 * validos}
            revisados += 1
            if dhondt(ok, conc) != {c: e for c, e in conc06[k].items() if e}:
                mal_esc.append("".join(k))
        R.datos["concejales"] = {"total": sum(sum(c.values()) for c in conc06.values()), "municipios_dhondt": revisados,
                                 "municipios_sin_concejales": len(sin_conc)}
        R.chk("Concejales: el 06 asigna concejales en todos los municipios del 05", not sin_conc,
              f"{len(sin_conc)} municipios, p. ej. {sin_conc[:5]}", grave=False)
        R.chk("Concejales: D'Hondt con barrera del 5 % reproduce el 06 (municipios con 7 o más)", not mal_esc,
              f"{len(mal_esc)} de {revisados} municipios (empates por sorteo u otros), p. ej. {mal_esc[:5]}", grave=False)
        for k in conc06:
            for c, e in conc06[k].items():
                if e:
                    porpartido[cab_siglas(c)] += e
    votnac = collections.Counter()
    for c, v in nac08.items():
        votnac[cab_siglas(c)] += v

    # resumen nacional
    t = nac07 or {}
    votantes = t.get("blancos", 0) + t.get("nulos", 0) + t.get("cand", 0)
    R.datos["nacional"] = {
        "censo_escrutinio_con_cera": t.get("censo"), "censo_ine": t.get("censo_ine"), "votantes": votantes,
        "participacion_pct": round(votantes / t["censo"] * 100, 2) if t.get("censo") else None,
        "blancos": t.get("blancos"), "nulos": t.get("nulos"), "votos_candidaturas": t.get("cand"),
        "mesas_07": t.get("mesas"), "datos_oficiales": t.get("oficial"),
        "escanos": dict(porpartido.most_common()), "votos": dict(votnac.most_common(12)),
    }
    cer = collections.Counter()
    for recs in cera.values():
        for r in recs:
            for f in ("censo", "blancos", "nulos", "cand"):
                cer[f] += r[f]
    R.datos["cera"] = {"censo": cer["censo"], "votantes": cer["blancos"] + cer["nulos"] + cer["cand"]}
    sin_cera = {f: sum(m[f] for m in mesas.values()) for f in ("censo", "blancos", "nulos", "cand")}
    vot_sc = sin_cera["blancos"] + sin_cera["nulos"] + sin_cera["cand"]
    R.datos["sin_cera"] = {"censo": sin_cera["censo"], "votantes": vot_sc,
                           "participacion_pct": round(vot_sc / sin_cera["censo"] * 100, 2) if sin_cera["censo"] else None}
    secciones = {k[0] + k[1] + k[2] + k[3][:3] for k in mesas}
    R.datos["secciones"] = len(secciones)
    R.datos["municipios"] = len(mun05)
    R.datos["no_oficiales_05"] = sum(1 for m in mun05.values() if m["oficial"] != "S")
    R.datos["anomalias"] = {
        "votantes_mayor_que_censo": [{"mesa": "-".join(k), "votantes": m["votantes"], "censo": m["censo"]} for k, m in exceso[:50]],
        "mesas_sin_votantes": ["-".join(k) for k in cero[:50]],
        "avances_no_crecientes": len(avmal),
    }

    # 5 · geografía
    if datos_dir:
        gj = os.path.join(datos_dir, "geom", f"{anio}.json")
        gp = os.path.join(datos_dir, "geom", f"{anio}.parquet")
        if os.path.exists(gp):
            import pyarrow.parquet as pq
            geo = set(pq.read_table(gp, columns=["cusec"])["cusec"].to_pylist())
            falta = sorted(secciones - geo)
            R.datos["geografia"] = {"seccionado": anio, "secciones_con_contorno": len(secciones & geo),
                                    "sin_contorno": len(falta), "ejemplos": falta[:20],
                                    "contorno_sin_mesas": len(geo - secciones)}
            R.chk(f"Geografía: secciones con contorno en el seccionado {anio} ≥ 99 %",
                  len(secciones & geo) >= 0.99 * len(secciones), f"{len(falta)} sin contorno", grave=False)
            del gj
    return R


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("zips", nargs="+")
    ap.add_argument("--informe")
    ap.add_argument("--datos", default=os.environ.get("ESPACIAL_DATA_DIR", ".espacial"))
    a = ap.parse_args(argv)
    salida, graves = [], 0
    for z in a.zips:
        R = revisar(z, a.datos if os.path.isdir(a.datos) else None)
        fallos = [c for c in R.checks if not c["ok"]]
        graves += sum(c["grave"] for c in fallos)
        d = R.datos
        if "fecha" not in d.get("proceso", {}):
            print(f"\n== {R.nombre} · tipo no admitido ==")
            graves += 1
            continue
        print(f"\n== {R.nombre} · {d['proceso']['titulo']} {d['proceso']['fecha']} ==")
        print(f"{len(R.checks) - len(fallos)} de {len(R.checks)} comprobaciones correctas")
        for c in fallos:
            print(("  FALLO " if c["grave"] else "  aviso ") + c["nombre"] + " · " + c["detalle"][:220])
        nac = d["nacional"]
        print(f"  mesas {d['mesas']:,} · secciones {d['secciones']:,} · municipios {d['municipios']:,} · "
              f"censo {nac['censo_escrutinio_con_cera']:,} · votantes {nac['votantes']:,} ({nac['participacion_pct']} %)")
        print("  escaños:", ", ".join(f"{k} {v}" for k, v in nac["escanos"].items()))
        salida.append({"fichero": R.nombre, "datos": d, "comprobaciones": R.checks})
    if a.informe:
        with open(a.informe, "w", encoding="utf-8") as f:
            json.dump(salida, f, ensure_ascii=False, indent=1)
    return 1 if graves else 0


if __name__ == "__main__":
    sys.exit(main())
