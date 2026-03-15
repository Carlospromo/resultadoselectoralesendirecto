"""Transform raw CSV data from the electoral API into dashboard-ready structures.

The CSV format from the Junta uses semicolon-separated fields.
This module maps those fields into the JSON structure the frontend expects.
"""

import logging
from datetime import datetime

import config
from demo_data import PARTIES

logger = logging.getLogger(__name__)

# Map party codes/siglas we receive from the API to our known party definitions
PARTY_LOOKUP = {p["siglas"].upper(): p for p in PARTIES}
# Aliases for party siglas that appear differently in API data
PARTY_ALIASES = {
    "SY": "SORIA YA!",
    # Common API variants (with/without spaces, hyphens)
    "PODEMOS-IU": "PODEMOS-IU",
    "PODEMOS - IU": "PODEMOS-IU",
    "PODEMOS IU": "PODEMOS-IU",
    "UNIDAS PODEMOS": "PODEMOS-IU",
    "PODEMOS-AV": "PODEMOS - AV",
    "PODEMOS AV": "PODEMOS - AV",
    "PODEMOSAV": "PODEMOS - AV",
    "PODEMOS-ALIANZA VERDE": "PODEMOS - AV",
    "PODEMOS - ALIANZA VERDE": "PODEMOS - AV",
    "PODEMOS-IU-AV": "PODEMOS - AV",
    "PODEMOS - IU - AV": "PODEMOS - AV",
    "PODEMOS-IU-ALIANZA VERDE": "PODEMOS - AV",
    "IU-MS-VQ": "IU-MS-VQ",
    "IU-MS": "IU-MS-VQ",
    "IU-MAS PAIS-VERDES EQUO": "IU-MS-VQ",
    "POR AVILA": "XAV",
    "POR ÁVILA": "XAV",
    "SORIA ¡YA!": "SORIA YA!",
    "SORIAYA": "SORIA YA!",
    "SORIA YA": "SORIA YA!",
    "CS": "Cs",
    "CIUDADANOS": "Cs",
    "C'S": "Cs",
    # Minor parties - API variants
    "PARTIDO COMUNISTA DE LOS TRABAJADORES DE ESPAÑA": "PCTE",
    "RECORTES CERO - GRUPO VERDE": "RECORTES CERO",
    "RECORTES CERO-GRUPO VERDE": "RECORTES CERO",
    "RC-GV": "RECORTES CERO",
    "ESCAÑOS EN BLANCO": "ESCAÑOS EN BLANCO",
    "EB": "ESCAÑOS EN BLANCO",
    "PARTIDO CASTELLANO": "PCAS",
    "FALANGE ESPAÑOLA DE LAS JONS": "FE de las JONS",
    "FE-JONS": "FE de las JONS",
    "FE DE LAS JONS": "FE de las JONS",
    "PARTIDO REGIONALISTA DEL PAÍS LEONÉS": "PREPAL",
    "ESPAÑA VACIADA": "ESPAÑA VACIADA",
    "EV": "ESPAÑA VACIADA",
}
for _alias, _canonical in PARTY_ALIASES.items():
    if _canonical.upper() in PARTY_LOOKUP:
        PARTY_LOOKUP[_alias.upper()] = PARTY_LOOKUP[_canonical.upper()]
PARTY_BY_CODE = {p["code"]: p for p in PARTIES}


def _safe_int(val, default=0):
    """Safely convert a value to int."""
    if val is None or val == "":
        return default
    try:
        return int(str(val).replace(".", "").replace(",", "").strip())
    except (ValueError, TypeError):
        return default


def _safe_float(val, default=0.0):
    """Safely convert a value to float."""
    if val is None or val == "":
        return default
    try:
        return float(str(val).replace(",", ".").strip())
    except (ValueError, TypeError):
        return default


def _find_field(row, *candidates):
    """Find a field value trying multiple possible column names."""
    for name in candidates:
        if name in row:
            return row[name]
        # Try case-insensitive
        for key in row:
            if key.strip().upper() == name.upper():
                return row[key]
    return None


def transform_escrutinio(rows, is_2022=False):
    """Transform escrutinio CSV rows into the structured format.

    The CSV typically contains one row per party per territorial unit,
    with columns for votes, percentage, seats, etc.

    Returns dict with community totals and province breakdowns.
    """
    if not rows:
        return None

    # Log column names for debugging on first call
    if rows:
        logger.info("Escrutinio CSV columns: %s", list(rows[0].keys()))

    provinces = {}
    community_parties = {}
    # Fallback: capture community-level row data directly (for endpoints
    # that return a single community-aggregate line, e.g. 2022 Totales)
    community_direct = None

    for row in rows:
        # Try to identify the territorial level and province
        prov_code = _find_field(
            row,
            "CODIGO_PROVINCIA", "COD_PROVINCIA", "CodProvincia",
            "cod_provincia", "CODPROVINCIA", "Provincia"
        )
        if prov_code is not None:
            prov_code = str(prov_code).strip().zfill(2)

        # A row is "community-level" if its province code is not a known CyL province.
        # This covers codes like "00", "08" (CyL aggregate), empty, etc.
        is_community = prov_code not in config.PROVINCES

        # Extract party info
        party_siglas = _find_field(
            row,
            "SIGLAS", "Siglas", "siglas", "PARTIDO", "Partido",
            "DENOMINACION", "Denominacion"
        )
        party_code = _find_field(
            row,
            "CODIGO_CANDIDATURA", "COD_CANDIDATURA", "CodCandidatura",
            "cod_candidatura", "CODCANDIDATURA"
        )

        votes = _safe_int(_find_field(
            row,
            "VOTOS", "Votos", "votos", "VOTOS_CANDIDATURA",
            "VotosCandidatura"
        ))
        pct_raw = _safe_float(_find_field(
            row,
            "PORCENTAJE", "Porcentaje", "porcentaje", "PCT",
            "PORCENTAJE_VOTOS", "PorcentajeVotos"
        ))
        seats = _safe_int(_find_field(
            row,
            "ESCANOS", "Escanos", "escanos", "ELECTOS",
            "Electos", "electos", "NUM_ELECTOS"
        ))

        # Extract general data (census, participation, etc.)
        census = _safe_int(_find_field(
            row,
            "CENSO", "Censo", "censo", "CENSO_ELECTORAL",
            "CensoElectoral"
        ))
        total_voters = _safe_int(_find_field(
            row,
            "VOTANTES", "Votantes", "votantes",
            "TOTAL_VOTANTES", "TotalVotantes"
        ))
        scrutiny_pct = _safe_float(_find_field(
            row,
            "PORCENTAJE_ESCRUTADO", "PorcentajeEscrutado",
            "porcentaje_escrutado", "PCT_ESCRUTADO", "Escrutado"
        ))
        blancos = _safe_int(_find_field(
            row,
            "VOTOS_BLANCOS", "VotosBlancos", "votos_blancos",
            "BLANCOS", "Blancos"
        ))
        nulos = _safe_int(_find_field(
            row,
            "VOTOS_NULOS", "VotosNulos", "votos_nulos",
            "NULOS", "Nulos"
        ))

        if party_siglas is None and party_code is None:
            continue

        party_siglas = str(party_siglas or "").strip().upper()
        # Normalize: remove dots (e.g. "P.S.O.E" -> "PSOE")
        party_siglas_norm = party_siglas.replace(".", "")

        # Find matching party definition (exact match or alias only, no substring)
        party_def = None
        if party_siglas_norm:
            party_def = PARTY_LOOKUP.get(party_siglas_norm)

        if party_def is None and party_code:
            # Code-based fallback: only use if siglas is reasonably close
            # (codes are NOT stable across elections — e.g. 0012 = PCTE in 2022, IU-MS-VQ in 2026)
            candidate = PARTY_BY_CODE.get(str(party_code).strip().zfill(4))
            if candidate:
                cand_norm = candidate["siglas"].upper().replace(".", "")
                if cand_norm == party_siglas_norm or party_siglas_norm in cand_norm or cand_norm in party_siglas_norm:
                    party_def = candidate
                else:
                    logger.info(
                        "Code %s matched %r but API siglas is %r — ignoring code match",
                        party_code, candidate["siglas"], party_siglas_norm
                    )

        if party_def is None and party_siglas_norm:
            logger.warning("Unknown party siglas: %r (code=%s)", party_siglas_norm, party_code)

        # Build party color from definition or use default
        color = party_def["color"] if party_def else "#666666"
        siglas_display = party_def["siglas"] if party_def else party_siglas
        code_display = party_def["code"] if party_def else (party_code or "9999")

        # pct as integer with 2 decimal places (e.g. 42.35% = 4235)
        pct = round(pct_raw * 100) if pct_raw > 0 else 0

        party_entry = {
            "code": code_display,
            "api_code": str(party_code or "").strip().zfill(4),
            "siglas": siglas_display,
            "votes": votes,
            "pct": pct,
            "seats": seats,
            "color": color,
        }

        if not is_community:
            if prov_code not in provinces:
                # Last-seat fields from API (same for all rows of this province)
                cod_ultima = str(_find_field(
                    row, "COD_ULTIMA_CANDIDATURA"
                ) or "").strip()
                cod_proxima = str(_find_field(
                    row, "COD_PROXIMA_CANDIDATURA"
                ) or "").strip()
                votos_faltantes = _safe_int(_find_field(
                    row, "VOTOS_FALTANTES"
                ))

                provinces[prov_code] = {
                    "province_code": prov_code,
                    "province_name": config.PROVINCES[prov_code],
                    "census": census,
                    "censo_escrutado": 0,
                    "scrutiny_pct": round(scrutiny_pct * 100),
                    "total_voters": total_voters,
                    "participation_pct": (
                        round(total_voters / census * 10000) if census > 0 else 0
                    ),
                    "abstention": census - total_voters if census > 0 else 0,
                    "abstention_pct": (
                        round((census - total_voters) / census * 10000)
                        if census > 0
                        else 0
                    ),
                    "blancos": blancos,
                    "blancos_pct": 0,
                    "nulos": nulos,
                    "nulos_pct": 0,
                    "total_seats": config.SEATS_PER_PROVINCE.get(prov_code, 0),
                    "cod_ultima_candidatura": cod_ultima,
                    "cod_proxima_candidatura": cod_proxima,
                    "votos_faltantes": votos_faltantes,
                    "parties": [],
                }
                # Update census/voters if this row has them
                if census > 0:
                    p = provinces[prov_code]
                    valid = total_voters - nulos if total_voters > 0 else 0
                    p["blancos_pct"] = (
                        round(blancos / valid * 10000) if valid > 0 else 0
                    )
                    p["nulos_pct"] = (
                        round(nulos / total_voters * 10000) if total_voters > 0 else 0
                    )
                    p["censo_escrutado"] = round(census * scrutiny_pct / 100)

            # Deduplicate: if this party (by siglas) already exists, merge votes/seats
            existing = None
            for ep in provinces[prov_code]["parties"]:
                if ep["siglas"] == siglas_display:
                    existing = ep
                    break
            if existing:
                existing["votes"] += votes
                existing["seats"] += seats
                # Recalculate percentage later (after all rows processed)
            else:
                provinces[prov_code]["parties"].append(party_entry)

            # Store raw API code → siglas mapping for last-seat resolution
            raw_api_code = str(party_code or "").strip().zfill(4)
            if raw_api_code and raw_api_code != "0000":
                if "candidature_map" not in provinces[prov_code]:
                    provinces[prov_code]["candidature_map"] = {}
                provinces[prov_code]["candidature_map"][raw_api_code] = {
                    "siglas": siglas_display,
                    "color": color,
                }

            # Accumulate for community totals (only from province rows
            # to avoid double-counting with community-aggregate rows)
            key = siglas_display
            if key not in community_parties:
                community_parties[key] = {
                    "code": code_display,
                    "siglas": siglas_display,
                    "votes": 0,
                    "seats": 0,
                    "color": color,
                }
            community_parties[key]["votes"] += votes
            community_parties[key]["seats"] += seats

        else:
            # Community-level row: capture data directly as fallback
            # (used when the endpoint only returns the community aggregate)
            if community_direct is None:
                community_direct = {
                    "census": census,
                    "total_voters": total_voters,
                    "blancos": blancos,
                    "nulos": nulos,
                    "scrutiny_pct": round(scrutiny_pct * 100),
                    "parties": [],
                }
            community_direct["parties"].append({
                "code": code_display,
                "siglas": siglas_display,
                "votes": votes,
                "pct": pct,
                "seats": seats,
                "color": color,
            })

    # Sort parties by votes in each province
    for prov in provinces.values():
        prov["parties"].sort(key=lambda p: -p["votes"])

    # Build community totals — prefer summing province data; fallback to
    # community_direct if the endpoint only returned aggregate-level rows.
    if provinces:
        total_census = sum(p.get("census", 0) for p in provinces.values())
        total_voters = sum(p.get("total_voters", 0) for p in provinces.values())
        total_blancos = sum(p.get("blancos", 0) for p in provinces.values())
        total_nulos = sum(p.get("nulos", 0) for p in provinces.values())
        total_abstention = sum(p.get("abstention", 0) for p in provinces.values())
        total_escrutado = sum(p.get("censo_escrutado", 0) for p in provinces.values())
        valid_votes = total_voters - total_nulos

        community_party_list = []
        for data in community_parties.values():
            pct = round(data["votes"] / valid_votes * 10000) if valid_votes > 0 else 0
            community_party_list.append({
                "code": data["code"],
                "siglas": data["siglas"],
                "votes": data["votes"],
                "pct": pct,
                "seats": data["seats"],
                "color": data["color"],
            })
        community_party_list.sort(key=lambda p: -p["votes"])

    elif community_direct:
        # No province-level rows; use community-aggregate row data directly
        total_census = community_direct["census"]
        total_voters = community_direct["total_voters"]
        total_blancos = community_direct["blancos"]
        total_nulos = community_direct["nulos"]
        total_abstention = total_census - total_voters
        valid_votes = total_voters - total_nulos
        total_escrutado = round(
            total_census * community_direct["scrutiny_pct"] / 10000
        )

        community_party_list = sorted(
            community_direct["parties"], key=lambda p: -p["votes"]
        )

    else:
        return None

    community = {
        "census": total_census,
        "censo_escrutado": total_escrutado,
        "scrutiny_pct": (
            round(total_escrutado / total_census * 10000) if total_census > 0 else 0
        ),
        "total_voters": total_voters,
        "participation_pct": (
            round(total_voters / total_census * 10000) if total_census > 0 else 0
        ),
        "abstention": total_abstention,
        "abstention_pct": (
            round(total_abstention / total_census * 10000) if total_census > 0 else 0
        ),
        "blancos": total_blancos,
        "blancos_pct": (
            round(total_blancos / valid_votes * 10000) if valid_votes > 0 else 0
        ),
        "nulos": total_nulos,
        "nulos_pct": (
            round(total_nulos / total_voters * 10000) if total_voters > 0 else 0
        ),
        "total_seats": config.TOTAL_SEATS,
        "parties": community_party_list,
    }

    return {
        "community": community,
        "provinces": provinces,
    }


def transform_municipios(rows, prov_code):
    """Transform municipality CSV rows into structured data."""
    if not rows:
        return []

    if rows:
        logger.info("Municipality CSV columns: %s", list(rows[0].keys()))

    # Group rows by municipality
    munis = {}
    for row in rows:
        muni_code = _find_field(
            row,
            "CODIGO_MUNICIPIO", "COD_MUNICIPIO", "CodMunicipio",
            "cod_municipio", "CODMUNICIPIO"
        )
        muni_name = _find_field(
            row,
            "NOMBRE_MUNICIPIO", "MUNICIPIO", "Municipio",
            "NombreMunicipio", "municipio"
        )
        if muni_code is None:
            continue

        muni_code = str(muni_code).strip()
        muni_name = str(muni_name or "").strip()

        if muni_code not in munis:
            census = _safe_int(_find_field(
                row, "CENSO", "Censo", "censo", "CENSO_ELECTORAL"
            ))
            total_voters = _safe_int(_find_field(
                row, "VOTANTES", "Votantes", "votantes", "TOTAL_VOTANTES"
            ))
            blancos = _safe_int(_find_field(
                row, "VOTOS_BLANCOS", "VotosBlancos", "BLANCOS"
            ))
            nulos = _safe_int(_find_field(
                row, "VOTOS_NULOS", "VotosNulos", "NULOS"
            ))
            scrutiny_pct = _safe_float(_find_field(
                row, "PORCENTAJE_ESCRUTADO", "PorcentajeEscrutado", "Escrutado"
            ))

            munis[muni_code] = {
                "province_code": prov_code,
                "municipality_code": muni_code,
                "municipality_name": muni_name,
                "census": census,
                "total_voters": total_voters,
                "participation_pct": (
                    round(total_voters / census * 10000) if census > 0 else 0
                ),
                "blancos": blancos,
                "nulos": nulos,
                "scrutiny_pct": round(scrutiny_pct * 100),
                "winner": "",
                "winner_color": "#666",
                "parties": [],
            }

        # Party data
        party_siglas = _find_field(
            row, "SIGLAS", "Siglas", "siglas", "PARTIDO", "DENOMINACION"
        )
        votes = _safe_int(_find_field(
            row, "VOTOS", "Votos", "votos", "VOTOS_CANDIDATURA"
        ))
        pct_raw = _safe_float(_find_field(
            row, "PORCENTAJE", "Porcentaje", "porcentaje"
        ))

        party_siglas_str = str(party_siglas or "").strip().upper()
        # Normalize: remove dots (e.g. "P.S.O.E" -> "PSOE")
        party_siglas_norm = party_siglas_str.replace(".", "")
        party_def = PARTY_LOOKUP.get(party_siglas_norm)

        color = party_def["color"] if party_def else "#666666"
        siglas_display = party_def["siglas"] if party_def else party_siglas_norm

        munis[muni_code]["parties"].append({
            "code": party_def["code"] if party_def else "9999",
            "siglas": siglas_display,
            "votes": votes,
            "pct": round(pct_raw * 100) if pct_raw > 0 else 0,
            "color": color,
        })

    # Set winner for each municipality
    result = []
    for muni in munis.values():
        muni["parties"].sort(key=lambda p: -p["votes"])
        if muni["parties"]:
            muni["winner"] = muni["parties"][0]["siglas"]
            muni["winner_color"] = muni["parties"][0]["color"]
        result.append(muni)

    return result


def transform_avances(rows):
    """Transform participation advance CSV rows."""
    if not rows:
        return []

    if rows:
        logger.info("Avances CSV columns: %s", list(rows[0].keys()))

    phases = []
    # Group by phase/hour
    phase_data = {}
    for row in rows:
        hour = _find_field(
            row, "HORA", "Hora", "hora", "FASE", "Fase", "fase"
        )
        prov_code = _find_field(
            row,
            "CODIGO_PROVINCIA", "COD_PROVINCIA", "CodProvincia", "Provincia"
        )
        census = _safe_int(_find_field(
            row, "CENSO", "Censo", "censo"
        ))
        participation = _safe_int(_find_field(
            row, "VOTANTES", "Votantes", "votantes",
            "PARTICIPACION", "Participacion"
        ))
        pct = _safe_float(_find_field(
            row, "PORCENTAJE", "Porcentaje", "porcentaje"
        ))

        hour_str = str(hour or "").strip()
        if hour_str not in phase_data:
            phase_data[hour_str] = {"provinces": {}, "total_census": 0, "total_part": 0}

        if prov_code:
            prov_code = str(prov_code).strip().zfill(2)
            phase_data[hour_str]["provinces"][prov_code] = {
                "province_code": prov_code,
                "province_name": config.PROVINCES.get(prov_code, ""),
                "census": census,
                "participation_count": participation,
                "participation_pct": round(pct * 100),
            }
            phase_data[hour_str]["total_census"] += census
            phase_data[hour_str]["total_part"] += participation

    for i, (hour, data) in enumerate(sorted(phase_data.items()), 1):
        total_pct = (
            round(data["total_part"] / data["total_census"] * 10000)
            if data["total_census"] > 0
            else 0
        )
        phases.append({
            "phase": i,
            "hour": hour,
            "community_pct": total_pct,
            "provinces": data["provinces"],
        })

    return phases


def compute_last_seat(provinces, candidaturas=None):
    """Build last seat analysis per province using API-provided fields.

    Each province dict already contains:
      - cod_ultima_candidatura: code of the party holding the last seat
      - cod_proxima_candidatura: code of the closest competitor
      - votos_faltantes: votes difference to overtake

    candidaturas: list of dicts from getCandidaturas endpoint with
      cod_candidatura, siglas, nombre — used as primary lookup.
    """
    # Build global code→siglas map from getCandidaturas endpoint
    global_cmap = {}
    if candidaturas:
        for c in candidaturas:
            code = str(c.get("cod_candidatura", "")).strip().zfill(4)
            siglas = str(c.get("siglas", "")).strip()
            if code and siglas:
                global_cmap[code] = siglas

    def _resolve(code, prov):
        """Resolve a candidature code to (siglas, color)."""
        if not code or code.strip("0") == "":
            return ("\u2014", "#666")
        padded = code.zfill(4)

        # 1. Try getCandidaturas global map (most reliable)
        siglas_from_api = global_cmap.get(padded)
        if siglas_from_api:
            # Normalize and find color from our PARTY_LOOKUP
            norm = siglas_from_api.upper().replace(".", "")
            party_def = PARTY_LOOKUP.get(norm)
            color = party_def["color"] if party_def else "#666"
            display = party_def["siglas"] if party_def else siglas_from_api
            return (display, color)

        # 2. Fallback: province candidature_map from totales parsing
        cmap = prov.get("candidature_map", {})
        info = cmap.get(padded)
        if info:
            return (info["siglas"], info["color"])

        return (code, "#666")

    analysis = []
    for prov_code, prov in provinces.items():
        seats = config.SEATS_PER_PROVINCE.get(prov_code, 0)
        if seats == 0:
            continue

        cod_ultima = prov.get("cod_ultima_candidatura", "")
        cod_proxima = prov.get("cod_proxima_candidatura", "")
        votos_faltantes = prov.get("votos_faltantes", 0)

        # Skip provinces with no seat allocation yet (codes are all zeros)
        if not cod_ultima or cod_ultima.strip("0") == "":
            continue

        last_seat_winner, winner_color = _resolve(cod_ultima, prov)
        closest_competitor, closest_color = _resolve(cod_proxima, prov)

        analysis.append({
            "province_code": prov_code,
            "province_name": config.PROVINCES[prov_code],
            "seats": seats,
            "last_seat_winner": last_seat_winner,
            "last_seat_winner_color": winner_color,
            "closest_competitor": closest_competitor,
            "closest_competitor_color": closest_color,
            "votes_difference": votos_faltantes,
        })

    return analysis
