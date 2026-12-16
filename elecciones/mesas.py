"""Resultados mesa a mesa (Congreso) y su agregación por sección censal.

Ficheros de mesas del manual de la API (apartado 2.4), uno por provincia:

- /mesas/getEscrutinio/2/{prov}.csv: recuento provisional de cada mesa,
  publicado al terminar el recuento provisional.
- /mesas/getAvances/2/{prov}.csv: participación de cada mesa en los avances,
  publicada al terminar cada fase.

Cada mesa trae municipio, distrito y sección, así que el código de sección
(provincia + municipio + distrito + sección) coincide con el CUSEC del INE y
permite cruzarla con la cartografía de secciones y con los indicadores del
Atlas de Distribución de Renta de los Hogares (ver elecciones/ine.py).

Son dos peticiones por provincia y solo cuando alguien consulta esa provincia;
el resultado se guarda en la caché de Django.
"""

import functools
import logging

from django.core.cache import cache

import config
from elecciones import analisis, api_client, ine
from elecciones.parties import group_of

logger = logging.getLogger(__name__)

_V = "v2"
_TTL_FULL = 6 * 3600      # recuento provisional publicado: casi no cambia
_TTL_EMPTY = 120          # aún no publicado: se vuelve a preguntar pronto


def _i(value):
    try:
        return int(str(value).strip() or 0)
    except ValueError:
        return 0


def parse_escrutinio(raw):
    """Registros de /mesas/getEscrutinio/2/{prov}.csv (campos en base 0).

    0 fecha · 1 comunidad · 2 provincia · 3 circunscripción · 4 municipio ·
    5 distrito · 6 sección · 7 letra de mesa · 8 nombre · 11 nº de mesas (1) ·
    12 censo · 13 censo totalizado · 15 votantes · 17 abstención · 19 blancos ·
    21 nulos · desde 23, bloques de 4: código, siglas, votos, % (2 decimales).
    """
    out = []
    for line in raw.splitlines():
        f = line.split(";")
        if len(f) < 23 or not f[4].strip():
            continue
        parties = []
        for i in range(23, len(f) - 3, 4):
            code = f[i].strip()
            if code and code != "0000":
                parties.append({"code": code, "siglas": f[i + 1].strip(), "votes": _i(f[i + 2])})
        out.append({
            "prov": f[2].strip(), "muni": f[4].strip(), "district": f[5].strip(),
            "section": f[6].strip(), "mesa": f[7].strip(), "name": f[8].strip(),
            "census": _i(f[12]), "census_counted": _i(f[13]), "voters": _i(f[15]),
            "blank": _i(f[19]), "null": _i(f[21]), "parties": parties,
        })
    return out


def parse_avances(raw):
    """Registros de /mesas/getAvances/2/{prov}.csv (campos en base 0).

    4 municipio · 5 distrito · 6 sección · 7 mesa · 12 constituida (1/0) ·
    13 suspendida · 14 censo · desde 17, dos bloques de 3 (uno por avance):
    mesa notificada (1/0), censo notificado, % de participación (2 decimales).
    """
    out = {}
    for line in raw.splitlines():
        f = line.split(";")
        if len(f) < 23 or not f[4].strip():
            continue
        key = (f[4].strip(), f[5].strip(), f[6].strip(), f[7].strip())
        avances = []
        for i in (17, 20):
            notified, census, pct = _i(f[i]), _i(f[i + 1]), _i(f[i + 2])
            avances.append({"census": census, "pct": pct} if notified else None)
        out[key] = {"constituted": _i(f[12]), "suspended": _i(f[13]), "avances": avances}
    return out


def _fetch(prov):
    code = config.ELECTION_CODE
    escrutinio = parse_escrutinio(api_client._get(f"/mesas/getEscrutinio/{code}/{prov}.csv"))
    try:
        avances = parse_avances(api_client._get(f"/mesas/getAvances/{code}/{prov}.csv"))
    except api_client.ApiError as exc:
        logger.warning("Sin avances por mesa de %s: %s", prov, exc)
        avances = {}
    return escrutinio, avances


def build_province(prov, escrutinio, avances, catalog):
    """Mesas y secciones de la provincia, agrupadas por municipio.

    Los votos de cada partido van en listas alineadas con `parties` (claves de
    familia), para que la respuesta pese poco incluso en Madrid o Barcelona.
    """
    party_index, parties = {}, []

    def pidx(code, siglas):
        info = catalog.resolve(code, siglas)
        if info["key"] not in party_index:
            party_index[info["key"]] = len(parties)
            parties.append({"key": info["key"], "siglas": siglas or info["siglas"], "color": info["color"],
                            "group": group_of(siglas or info["siglas"])})
        return party_index[info["key"]]

    munis = {}
    for m in escrutinio:
        cusec = m["prov"] + m["muni"] + m["district"] + m["section"]
        votes = {}
        for p in m["parties"]:
            if p["votes"] > 0:
                i = pidx(p["code"], p["siglas"])
                votes[i] = votes.get(i, 0) + p["votes"]
        av = avances.get((m["muni"], m["district"], m["section"], m["mesa"]))
        mesa = {
            "id": f'{m["district"]}-{m["section"]}-{m["mesa"]}', "cusec": cusec,
            "census": m["census"], "counted": m["census_counted"], "voters": m["voters"],
            "blank": m["blank"], "null": m["null"], "votes": votes,
            "avances": [a["pct"] if a else None for a in av["avances"]] if av else None,
        }
        mu = munis.setdefault(m["prov"] + m["muni"], {"mesas": [], "sections": {}})
        mu["mesas"].append(mesa)
        s = mu["sections"].setdefault(cusec, {
            "cusec": cusec, "district": m["district"], "section": m["section"], "mesas": 0,
            "census": 0, "counted": 0, "voters": 0, "blank": 0, "null": 0, "votes": {},
            "_av": [[0, 0], [0, 0]],
        })
        for k in ("census", "counted", "voters", "blank", "null"):
            s[k] += mesa[k]
        s["mesas"] += 1
        for i, v in votes.items():
            s["votes"][i] = s["votes"].get(i, 0) + v
        if av:
            for j, a in enumerate(av["avances"]):
                if a:
                    s["_av"][j][0] += a["census"] * a["pct"]
                    s["_av"][j][1] += a["census"]
    for mu in munis.values():
        for s in mu["sections"].values():
            s["avances"] = [round(n / d) if d else None for n, d in s.pop("_av")]
        mu["sections"] = sorted(mu["sections"].values(), key=lambda x: x["cusec"])
        mu["mesas"].sort(key=lambda x: x["id"])
    return {"parties": parties, "municipalities": munis}


def _summary(muni_code, mu):
    secs = mu["sections"]
    return {
        "code": muni_code, "sections": len(secs), "mesas": len(mu["mesas"]),
        "census": sum(s["census"] for s in secs), "voters": sum(s["voters"] for s in secs),
    }


def get_province(prov):
    """Provincia procesada (de la caché o de la API). None si aún no hay fichero."""
    key = f"mesas:{_V}:{prov}"
    data = cache.get(key)
    if data is not None:
        return data or None
    from elecciones import store   # evita el import circular al arrancar
    with store._lock_for(key):
        data = cache.get(key)
        if data is not None:
            return data or None
        try:
            escrutinio, avances = _fetch(prov)
        except api_client.ApiError as exc:
            logger.warning("Sin mesas de %s: %s", prov, exc)
            return None
        if not escrutinio:
            cache.set(key, {}, _TTL_EMPTY)
            return None
        data = build_province(prov, escrutinio, avances, store._catalog())
        cache.set(key, data, _TTL_FULL)
        return data


def province_summary(prov):
    data = get_province(prov)
    if data is None:
        return None
    return {
        "prov": prov,
        "municipalities": [_summary(code, mu) for code, mu in sorted(data["municipalities"].items())],
        "ine": ine.metadata(prov),
    }


def municipality(prov, muni_code):
    """Secciones y mesas de un municipio, con los indicadores del INE de cada sección."""
    data = get_province(prov)
    if data is None:
        return None
    mu = data["municipalities"].get(muni_code)
    if mu is None:
        return {"parties": [], "sections": [], "mesas": [], "summary": None, "ine": ine.metadata(prov)}
    ine_secs = ine.sections(prov)
    names = ine.barrios(muni_code)
    prev = ine.mesas_2023(prov)["sections"]
    ine22 = ine.sections_ine(prov, 2022)
    named = names.get("sections", {})
    sections = []
    an = analisis.por_seccion(prov)
    for s in mu["sections"]:
        row = dict(s)
        if s["cusec"] in an:
            row["an"] = an[s["cusec"]]
        row["ine"] = ine_secs.get(s["cusec"])
        if s["cusec"] in named:
            row["dname"], row["barrio"] = named[s["cusec"]]
        p23 = prev.get(s["cusec"])
        if p23:
            row["prev"] = {"census": p23["c"], "voters": p23["v"], "null": p23["n"], "groups": p23["g"],
                           "stable": ine.comparable(s["census"], p23["c"]), "ine": ine22.get(s["cusec"])}
        sections.append(row)
    used = sorted({i for s in sections for i in s["votes"]})
    remap = {old: new for new, old in enumerate(used)}

    def compact(votes):
        return {remap[i]: v for i, v in votes.items()}

    for s in sections:
        s["votes"] = compact(s["votes"])
    mesas = [dict(m, votes=compact(m["votes"])) for m in mu["mesas"]]
    return {
        "parties": [data["parties"][i] for i in used],
        "sections": sections,
        "mesas": mesas,
        "summary": _summary(muni_code, mu),
        "ine": ine.metadata(prov),
        "ine_municipality": ine.municipality(prov, muni_code),
        "barrios_source": names.get("source"),
        "tipos": analisis.TIPOS,
        # grupos sin votos en julio de 2023 en la provincia (p. ej. VOX en Santa Cruz de Tenerife, cuya lista
        # no concurrió): su variación frente a 2023 no es comparable
        "sin_2023": _sin_2023(prov),
    }


@functools.lru_cache(maxsize=64)
def _sin_2023(prov):
    tot = {}
    for s in ine.mesas_2023(prov)["sections"].values():
        for g, v in s["g"].items():
            tot[g] = tot.get(g, 0) + v
    principales = ("PP", "PSOE", "VOX", "SUMAR")
    return [g for g in principales if not tot.get(g)] if tot else []


def province_sections(prov):
    """Todas las secciones de la provincia (sin mesas), para las correlaciones provinciales."""
    data = get_province(prov)
    if data is None:
        return None
    ine_secs = ine.sections(prov)
    keys = ("cusec", "census", "voters", "null", "votes")
    sections = []
    for mu in data["municipalities"].values():
        for s in mu["sections"]:
            row = {k: s[k] for k in keys}
            row["ine"] = ine_secs.get(s["cusec"])
            sections.append(row)
    return {"parties": data["parties"], "sections": sections, "ine": ine.metadata(prov)}
