"""Convierte los registros de la API en las estructuras que consume el panel.

Los totales estatales, de comunidad y de provincia se toman TAL CUAL los da
la API (registros TO / CM / PR): no se recalcula ni se suma nada, de modo que
el panel coincide siempre con la web oficial de resultados.
"""

import config

_COUNT_KEYS = (
    "census", "censo_escrutado", "scrutiny_pct", "total_voters", "participation_pct",
    "abstention", "abstention_pct", "blancos", "blancos_pct", "nulos", "nulos_pct",
)


def _constitucion(av):
    """Constitución de mesas y cobertura de cada avance (registro de avances)."""
    return {
        "mesas": av["mesas"],
        "constituidas": av["mesas_constituidas"],
        "suspendidas": av["mesas_suspendidas"],
        "census": av["census"],
        "census_constituidas": av["census_constituidas"],
        "census_suspendidas": av["census_suspendidas"],
        "avances": [{"mesas": x["mesas"], "census": x["census"]} for x in av["avances"]],
    }


def _party_list(parties, catalog, limit=None):
    """Candidaturas con votos, con familia y color, ordenadas por votos."""
    merged = {}
    for p in parties:
        if p["votes"] <= 0 and p["seats"] <= 0:
            continue
        info = catalog.resolve(p["code"], p["siglas"])
        cur = merged.get(info["key"])
        if cur:  # dos candidaturas de la misma agrupación en el mismo ámbito
            cur["votes"] += p["votes"]
            cur["pct"] += p["pct"]
            cur["seats"] += p["seats"]
        else:
            merged[info["key"]] = {
                "key": info["key"],
                "siglas": p["siglas"],
                "votes": p["votes"],
                "pct": p["pct"],
                "seats": p["seats"],
                "color": info["color"],
            }
    out = sorted(merged.values(), key=lambda x: (-x["votes"], -x["seats"]))
    return out[:limit] if limit else out


def _territory(rec, catalog):
    t = {k: rec[k] for k in _COUNT_KEYS}
    t["name"] = rec["name"]
    t["mesas"] = rec["mesas"]
    t["total_seats"] = rec["seats"]
    t["parties"] = _party_list(rec["parties"], catalog)
    return t


def _last_seat(rec, catalog):
    """Último escaño en disputa de una provincia (campos 20-22 del registro)."""
    if not rec["cod_ultima"].strip("0") or not rec["cod_proxima"].strip("0"):
        return None
    siglas = {p["code"]: p["siglas"] for p in rec["parties"]}

    def side(code):
        info = catalog.resolve(code, siglas.get(code, ""))
        return siglas.get(code) or info["siglas"], info["color"]

    w, wc = side(rec["cod_ultima"])
    c, cc = side(rec["cod_proxima"])
    return {
        "province_code": rec["prov"],
        "province_name": rec["name"],
        "seats": rec["seats"],
        "last_seat_winner": w,
        "last_seat_winner_color": wc,
        "closest_competitor": c,
        "closest_competitor_color": cc,
        "votes_difference": rec["votos_faltantes"],
    }


def build_totales(records, catalog, avances=None, avances_prev=None):
    """Estructura estatal / comunidades / provincias a partir de los registros.

    Devuelve None si no hay registro de Total Estatal.
    """
    av_index = {}
    for a in avances or []:
        av_index[(a["type"], a["ccaa"], a["prov"])] = a

    prev = avances_prev or {}
    national = None
    communities, provinces, last_seat = {}, {}, []
    timestamp = ""
    for rec in records:
        t = _territory(rec, catalog)
        av = av_index.get((rec["type"], rec["ccaa"], rec["prov"]))
        if av:
            t["avances"] = [x["pct"] for x in av["avances"]]
            t["mesas_constituidas"] = av["mesas_constituidas"]
            t["constitucion"] = _constitucion(av)
        timestamp = max(timestamp, rec["timestamp"])
        if rec["type"] == "TO":
            previous = prev.get("national")
        elif rec["type"] == "CM":
            previous = prev.get("communities", {}).get(rec["ccaa"])
        else:
            previous = prev.get("provinces", {}).get(rec["prov"])
        if previous:
            t["avances_prev"] = previous
        if rec["type"] == "TO":
            national = t
        elif rec["type"] == "CM":
            t["code"] = rec["ccaa"]
            communities[rec["ccaa"]] = t
        elif rec["type"] == "PR":
            t["code"] = rec["prov"]
            t["community_code"] = rec["ccaa"]
            provinces[rec["prov"]] = t
            ls = _last_seat(rec, catalog)
            if ls:
                last_seat.append(ls)
    if national is None:
        return None

    last_seat.sort(key=lambda x: x["votes_difference"])
    if national["scrutiny_pct"] >= 10000:
        phase = "final"
    elif national["censo_escrutado"] > 0:
        phase = "escrutinio"
    else:
        phase = "previo"
    return {
        "timestamp": timestamp,
        "phase": phase,
        "national": national,
        "communities": communities,
        "provinces": provinces,
        "last_seat": last_seat,
    }


def build_history_record(envio, records, catalog, avances=None):
    """Resumen de un envío para la evolución: total estatal y candidaturas principales."""
    total = next((r for r in records or [] if r["type"] == "TO"), None)
    av = next((a for a in avances or [] if a["type"] == "TO"), None)
    if total is None and av is None:
        return None
    parties = _party_list(total["parties"], catalog, 14) if total else []
    return {
        "envio": envio,
        # antes del recuento la hora buena es la del fichero de avances (el de
        # totales va a 00:00); por la noche manda el de totales: se toma la mayor
        "ts": max(x["timestamp"] for x in (av, total) if x),
        "mesas": (av or total)["mesas"],
        "constituidas": av["mesas_constituidas"] if av else 0,
        "suspendidas": av["mesas_suspendidas"] if av else 0,
        "avances": [x["pct"] for x in av["avances"]] if av else [],
        "scrutiny_pct": total["scrutiny_pct"] if total else 0,
        "participation_pct": total["participation_pct"] if total else 0,
        "parties": [{k: p[k] for k in ("key", "siglas", "color", "seats", "pct", "votes")} for p in parties],
    }


def build_municipios(records, catalog, avances=None, avances_prev=None):
    """Municipios de una provincia (los distritos van aparte, sin mezclar).

    `avances`: registros de getAvancesMunicipios; se añaden como lista de
    porcentajes (uno por avance) a cada municipio o distrito.
    """
    av_index = {(a["muni"], a["district"]): a for a in avances or []}
    prev = avances_prev or {}
    municipalities, districts = [], []
    for rec in records:
        m = {
            "code": rec["prov"] + rec["muni"],
            "name": rec["name"],
            "census": rec["census"],
            "scrutiny_pct": rec["scrutiny_pct"],
            "total_voters": rec["total_voters"],
            "participation_pct": rec["participation_pct"],
            "parties": [
                {k: p[k] for k in ("key", "siglas", "votes", "pct", "color")}
                for p in _party_list(rec["parties"], catalog, config.MUNICIPALITY_MAX_PARTIES)
            ],
        }
        av = av_index.get((rec["muni"], rec["district"]))
        if av is not None:
            m["avances"] = [x["pct"] for x in av["avances"]]
            m["constitucion"] = _constitucion(av)
        if rec["district"] == "99":
            previous = prev.get("municipalities", {}).get(m["code"])
        else:
            previous = prev.get("districts", {}).get(f'{m["code"]}-{rec["district"]}')
        if previous:
            m["avances_prev"] = previous
        if rec["district"] == "99":
            municipalities.append(m)
        else:
            m["district"] = rec["district"]
            districts.append(m)
    return {"municipalities": municipalities, "districts": districts}
