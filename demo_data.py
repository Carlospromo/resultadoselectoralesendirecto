"""Generate realistic demo data for the electoral dashboard."""

import random
import math
from datetime import datetime
from config import PROVINCES, SEATS_PER_PROVINCE, TOTAL_SEATS

# Party definitions with colors
PARTIES = [
    {
        "code": "0001",
        "siglas": "PP",
        "nombre": "PARTIDO POPULAR",
        "color": "#1D6FB4",
        "group": "PP",
    },
    {
        "code": "0002",
        "siglas": "PSOE",
        "nombre": "PARTIDO SOCIALISTA OBRERO ESPAÑOL",
        "color": "#E30613",
        "group": "PSOE",
    },
    {
        "code": "0003",
        "siglas": "VOX",
        "nombre": "VOX",
        "color": "#63BE21",
        "group": "VOX",
    },
    {
        "code": "0004",
        "siglas": "SORIA YA!",
        "nombre": "SORIA ¡YA!",
        "color": "#8B45A6",
        "group": "SORIA",
    },
    {
        "code": "0005",
        "siglas": "UPL",
        "nombre": "UNIÓN DEL PUEBLO LEONÉS",
        "color": "#7B2D8E",
        "group": "UPL",
    },
    {
        "code": "0006",
        "siglas": "XAV",
        "nombre": "POR ÁVILA",
        "color": "#FF8C00",
        "group": "XAV",
    },
    {
        "code": "0007",
        "siglas": "PODEMOS-IU",
        "nombre": "PODEMOS-IZQUIERDA UNIDA",
        "color": "#6B2F6B",
        "group": "POD",
    },
    {
        "code": "0008",
        "siglas": "Cs",
        "nombre": "CIUDADANOS",
        "color": "#EB6109",
        "group": "Cs",
    },
    {
        "code": "0009",
        "siglas": "ESPAÑA VACIADA",
        "nombre": "ESPAÑA VACIADA",
        "color": "#2ECC71",
        "group": "EV",
    },
    {
        "code": "0010",
        "siglas": "PACMA",
        "nombre": "PACMA",
        "color": "#00A859",
        "group": "PACMA",
    },
    {
        "code": "0011",
        "siglas": "PODEMOS - AV",
        "nombre": "PODEMOS - ALIANZA VERDE",
        "color": "#6B2F6B",
        "group": "POD-AV",
    },
    {
        "code": "0012",
        "siglas": "IU-MS-VQ",
        "nombre": "IZQUIERDA UNIDA - MÁS PAÍS - VERDES EQUO",
        "color": "#C02020",
        "group": "IU-MS",
    },
    {
        "code": "0013",
        "siglas": "PCTE",
        "nombre": "PARTIDO COMUNISTA DE LOS TRABAJADORES DE ESPAÑA",
        "color": "#CC0000",
        "group": "PCTE",
    },
    {
        "code": "0014",
        "siglas": "PREPAL",
        "nombre": "PARTIDO REGIONALISTA DEL PAÍS LEONÉS",
        "color": "#8B4513",
        "group": "PREPAL",
    },
    {
        "code": "0015",
        "siglas": "CILUS",
        "nombre": "CIUDADANOS LIBRES UNIDOS",
        "color": "#4682B4",
        "group": "CILUS",
    },
    {
        "code": "0016",
        "siglas": "RECORTES CERO",
        "nombre": "RECORTES CERO - GRUPO VERDE",
        "color": "#006400",
        "group": "RC",
    },
    {
        "code": "0017",
        "siglas": "CENTRADOS",
        "nombre": "CENTRADOS",
        "color": "#FF6347",
        "group": "CENTRADOS",
    },
    {
        "code": "0018",
        "siglas": "PCAS",
        "nombre": "PARTIDO CASTELLANO",
        "color": "#800020",
        "group": "PCAS",
    },
    {
        "code": "0019",
        "siglas": "ESCAÑOS EN BLANCO",
        "nombre": "ESCAÑOS EN BLANCO",
        "color": "#CCCCCC",
        "group": "EB",
    },
    {
        "code": "0020",
        "siglas": "FE de las JONS",
        "nombre": "FALANGE ESPAÑOLA DE LAS JONS",
        "color": "#003366",
        "group": "FE",
    },
]

# Main parties that ran in each election (used to filter demo data generation)
# Minor parties (PCTE, PREPAL, etc.) are only shown when they appear in real API data
_DEMO_PARTIES = {"PP", "PSOE", "VOX", "SORIA YA!", "UPL", "XAV",
                 "PODEMOS-IU", "Cs", "ESPAÑA VACIADA", "PACMA",
                 "PODEMOS - AV", "IU-MS-VQ"}
PARTIES_2026_SIGLAS = _DEMO_PARTIES - {"PODEMOS-IU", "Cs"}
PARTIES_2022_SIGLAS = _DEMO_PARTIES - {"PODEMOS - AV", "IU-MS-VQ"}

# Base vote share by province (approximate realistic distributions)
BASE_SHARES_2026 = {
    "05": {
        "PP": 0.42,
        "PSOE": 0.22,
        "VOX": 0.14,
        "XAV": 0.10,
        "PODEMOS - AV": 0.03,
        "IU-MS-VQ": 0.01,
        "ESPAÑA VACIADA": 0.03,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "09": {
        "PP": 0.44,
        "PSOE": 0.21,
        "VOX": 0.13,
        "XAV": 0.0,
        "PODEMOS - AV": 0.03,
        "IU-MS-VQ": 0.02,
        "ESPAÑA VACIADA": 0.04,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "24": {
        "PP": 0.34,
        "PSOE": 0.26,
        "VOX": 0.10,
        "UPL": 0.12,
        "PODEMOS - AV": 0.04,
        "IU-MS-VQ": 0.02,
        "ESPAÑA VACIADA": 0.03,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "XAV": 0.0,
    },
    "34": {
        "PP": 0.43,
        "PSOE": 0.23,
        "VOX": 0.13,
        "XAV": 0.0,
        "PODEMOS - AV": 0.03,
        "IU-MS-VQ": 0.02,
        "ESPAÑA VACIADA": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "37": {
        "PP": 0.45,
        "PSOE": 0.22,
        "VOX": 0.12,
        "XAV": 0.0,
        "PODEMOS - AV": 0.03,
        "IU-MS-VQ": 0.02,
        "ESPAÑA VACIADA": 0.04,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "40": {
        "PP": 0.46,
        "PSOE": 0.20,
        "VOX": 0.14,
        "XAV": 0.0,
        "PODEMOS - AV": 0.03,
        "IU-MS-VQ": 0.01,
        "ESPAÑA VACIADA": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "42": {
        "PP": 0.32,
        "PSOE": 0.18,
        "VOX": 0.10,
        "SORIA YA!": 0.25,
        "PODEMOS - AV": 0.02,
        "IU-MS-VQ": 0.01,
        "ESPAÑA VACIADA": 0.04,
        "PACMA": 0.01,
        "XAV": 0.0,
        "UPL": 0.0,
    },
    "47": {
        "PP": 0.41,
        "PSOE": 0.24,
        "VOX": 0.13,
        "XAV": 0.0,
        "PODEMOS - AV": 0.05,
        "IU-MS-VQ": 0.02,
        "ESPAÑA VACIADA": 0.03,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "49": {
        "PP": 0.38,
        "PSOE": 0.25,
        "VOX": 0.11,
        "UPL": 0.05,
        "PODEMOS - AV": 0.03,
        "IU-MS-VQ": 0.02,
        "ESPAÑA VACIADA": 0.06,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "XAV": 0.0,
    },
}

# 2022 election results (approximate real results)
BASE_SHARES_2022 = {
    "05": {
        "PP": 0.38,
        "PSOE": 0.18,
        "VOX": 0.20,
        "XAV": 0.08,
        "PODEMOS-IU": 0.06,
        "ESPAÑA VACIADA": 0.02,
        "Cs": 0.04,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "09": {
        "PP": 0.40,
        "PSOE": 0.18,
        "VOX": 0.18,
        "XAV": 0.0,
        "PODEMOS-IU": 0.06,
        "ESPAÑA VACIADA": 0.03,
        "Cs": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "24": {
        "PP": 0.30,
        "PSOE": 0.22,
        "VOX": 0.15,
        "UPL": 0.14,
        "PODEMOS-IU": 0.07,
        "ESPAÑA VACIADA": 0.02,
        "Cs": 0.04,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "XAV": 0.0,
    },
    "34": {
        "PP": 0.39,
        "PSOE": 0.19,
        "VOX": 0.19,
        "XAV": 0.0,
        "PODEMOS-IU": 0.06,
        "ESPAÑA VACIADA": 0.04,
        "Cs": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "37": {
        "PP": 0.41,
        "PSOE": 0.19,
        "VOX": 0.18,
        "XAV": 0.0,
        "PODEMOS-IU": 0.06,
        "ESPAÑA VACIADA": 0.03,
        "Cs": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "40": {
        "PP": 0.42,
        "PSOE": 0.17,
        "VOX": 0.20,
        "XAV": 0.0,
        "PODEMOS-IU": 0.05,
        "ESPAÑA VACIADA": 0.04,
        "Cs": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "42": {
        "PP": 0.28,
        "PSOE": 0.14,
        "VOX": 0.16,
        "SORIA YA!": 0.28,
        "PODEMOS-IU": 0.04,
        "ESPAÑA VACIADA": 0.03,
        "Cs": 0.03,
        "PACMA": 0.01,
        "XAV": 0.0,
        "UPL": 0.0,
    },
    "47": {
        "PP": 0.37,
        "PSOE": 0.20,
        "VOX": 0.18,
        "XAV": 0.0,
        "PODEMOS-IU": 0.08,
        "ESPAÑA VACIADA": 0.02,
        "Cs": 0.05,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "UPL": 0.0,
    },
    "49": {
        "PP": 0.34,
        "PSOE": 0.21,
        "VOX": 0.16,
        "UPL": 0.06,
        "PODEMOS-IU": 0.06,
        "ESPAÑA VACIADA": 0.05,
        "Cs": 0.04,
        "PACMA": 0.01,
        "SORIA YA!": 0.0,
        "XAV": 0.0,
    },
}

# Census per province (approximate)
CENSUS = {
    "05": 131000,
    "09": 293000,
    "24": 380000,
    "34": 131000,
    "37": 271000,
    "40": 123000,
    "42": 72000,
    "47": 420000,
    "49": 139000,
}

# Sample municipalities per province
MUNICIPALITIES = {
    "05": [
        ("001", "Ávila"),
        ("002", "Arenas de San Pedro"),
        ("003", "Arévalo"),
        ("004", "El Barco de Ávila"),
        ("005", "Candeleda"),
        ("006", "Cebreros"),
        ("007", "Las Navas del Marqués"),
        ("008", "El Tiemblo"),
        ("009", "Sotillo de la Adrada"),
    ],
    "09": [
        ("001", "Burgos"),
        ("002", "Aranda de Duero"),
        ("003", "Miranda de Ebro"),
        ("004", "Briviesca"),
        ("005", "Lerma"),
        ("006", "Medina de Pomar"),
        ("007", "Villarcayo"),
        ("008", "Salas de los Infantes"),
        ("009", "Roa"),
    ],
    "24": [
        ("001", "León"),
        ("002", "Ponferrada"),
        ("003", "San Andrés del Rabanedo"),
        ("004", "Astorga"),
        ("005", "La Bañeza"),
        ("006", "Bembibre"),
        ("007", "Villaquilambre"),
        ("008", "Cacabelos"),
        ("009", "Valencia de Don Juan"),
    ],
    "34": [
        ("001", "Palencia"),
        ("002", "Aguilar de Campoo"),
        ("003", "Guardo"),
        ("004", "Venta de Baños"),
        ("005", "Dueñas"),
        ("006", "Saldaña"),
        ("007", "Carrión de los Condes"),
        ("008", "Villamuriel de Cerrato"),
        ("009", "Herrera de Pisuerga"),
    ],
    "37": [
        ("001", "Salamanca"),
        ("002", "Béjar"),
        ("003", "Ciudad Rodrigo"),
        ("004", "Santa Marta de Tormes"),
        ("005", "Peñaranda de Bracamonte"),
        ("006", "Carbajosa de la Sagrada"),
        ("007", "Villares de la Reina"),
        ("008", "Guijuelo"),
        ("009", "Alba de Tormes"),
    ],
    "40": [
        ("001", "Segovia"),
        ("002", "Cuéllar"),
        ("003", "El Espinar"),
        ("004", "San Ildefonso"),
        ("005", "Cantalejo"),
        ("006", "Carbonero el Mayor"),
        ("007", "Nava de la Asunción"),
        ("008", "Palazuelos de Eresma"),
        ("009", "Turégano"),
    ],
    "42": [
        ("001", "Soria"),
        ("002", "Almazán"),
        ("003", "El Burgo de Osma"),
        ("004", "San Esteban de Gormaz"),
        ("005", "Ólvega"),
        ("006", "San Leonardo de Yagüe"),
        ("007", "Ágreda"),
        ("008", "Covaleda"),
        ("009", "Arcos de Jalón"),
    ],
    "47": [
        ("001", "Valladolid"),
        ("002", "Medina del Campo"),
        ("003", "Laguna de Duero"),
        ("004", "Arroyo de la Encomienda"),
        ("005", "Tordesillas"),
        ("006", "Íscar"),
        ("007", "Tudela de Duero"),
        ("008", "Peñafiel"),
        ("009", "Simancas"),
    ],
    "49": [
        ("001", "Zamora"),
        ("002", "Benavente"),
        ("003", "Toro"),
        ("004", "Morales del Vino"),
        ("005", "Puebla de Sanabria"),
        ("006", "Villalpando"),
        ("007", "Fuentesaúco"),
        ("008", "Bermillo de Sayago"),
        ("009", "Corrales del Vino"),
    ],
}


def dhondt(votes: dict, seats: int, threshold: float = 0.03) -> dict:
    """Apply D'Hondt method to allocate seats."""
    total_votes = sum(votes.values())
    eligible = (
        {k: v for k, v in votes.items() if v / total_votes >= threshold}
        if total_votes > 0
        else {}
    )

    result = {k: 0 for k in votes}
    if not eligible or seats == 0:
        return result

    for _ in range(seats):
        quotients = {k: v / (result[k] + 1) for k, v in eligible.items()}
        winner = max(quotients, key=quotients.get)
        result[winner] += 1

    return result


def generate_scrutiny_progress(target_pct=85.0):
    """Generate a random scrutiny progress percentage."""
    return round(random.uniform(max(0, target_pct - 15), min(100, target_pct + 10)), 2)


def generate_province_results(prov_code, shares, census, scrutiny_pct=None,
                              allowed_siglas=None):
    """Generate realistic results for a province."""
    if scrutiny_pct is None:
        scrutiny_pct = generate_scrutiny_progress()

    participation_rate = random.uniform(0.58, 0.68)
    total_voters = int(census * participation_rate)
    censo_escrutado = int(census * scrutiny_pct / 100)

    blancos = int(total_voters * random.uniform(0.008, 0.015))
    nulos = int(total_voters * random.uniform(0.003, 0.008))
    valid_votes = total_voters - nulos
    candidate_votes = valid_votes - blancos

    # Filter parties to only those that ran in this election
    active_parties = [p for p in PARTIES if allowed_siglas is None or p["siglas"] in allowed_siglas]

    # Generate votes per party
    party_votes = {}
    for party in active_parties:
        siglas = party["siglas"]
        share = shares.get(siglas, 0.0)
        if share > 0:
            noise = random.uniform(-0.03, 0.03)
            adjusted = max(0.001, share + noise)
            party_votes[siglas] = adjusted
        else:
            party_votes[siglas] = 0.0

    # Normalize
    total_share = sum(party_votes.values())
    if total_share > 0:
        party_votes = {k: v / total_share for k, v in party_votes.items()}

    # Convert to actual votes
    vote_counts = {}
    remaining = candidate_votes
    sorted_parties = sorted(party_votes.items(), key=lambda x: -x[1])
    for i, (siglas, share) in enumerate(sorted_parties):
        if i == len(sorted_parties) - 1:
            vote_counts[siglas] = max(0, remaining)
        else:
            v = int(candidate_votes * share)
            vote_counts[siglas] = v
            remaining -= v

    # D'Hondt seat allocation
    seats = SEATS_PER_PROVINCE.get(prov_code, 0)
    seat_allocation = (
        dhondt(vote_counts, seats) if seats > 0 else {k: 0 for k in vote_counts}
    )

    results = []
    for party in active_parties:
        siglas = party["siglas"]
        v = vote_counts.get(siglas, 0)
        s = seat_allocation.get(siglas, 0)
        pct = (
            round(v / valid_votes * 10000) if valid_votes > 0 else 0
        )  # two decimals as integer
        results.append(
            {
                "code": party["code"],
                "siglas": siglas,
                "votes": v,
                "pct": pct,
                "seats": s,
                "color": party["color"],
            }
        )

    return {
        "province_code": prov_code,
        "province_name": PROVINCES[prov_code],
        "census": census,
        "censo_escrutado": censo_escrutado,
        "scrutiny_pct": round(scrutiny_pct * 100),  # as integer with 2 decimal places
        "total_voters": total_voters,
        "participation_pct": round(participation_rate * 10000),
        "abstention": census - total_voters,
        "abstention_pct": round((1 - participation_rate) * 10000),
        "blancos": blancos,
        "blancos_pct": round(blancos / valid_votes * 10000) if valid_votes > 0 else 0,
        "nulos": nulos,
        "nulos_pct": round(nulos / total_voters * 10000) if total_voters > 0 else 0,
        "total_seats": seats,
        "parties": sorted(results, key=lambda x: -x["votes"]),
    }


def generate_municipality_results(
    prov_code, muni_code, muni_name, shares, scrutiny_pct=None,
    allowed_siglas=None
):
    """Generate results for a municipality."""
    if scrutiny_pct is None:
        scrutiny_pct = generate_scrutiny_progress()

    # Capital municipalities are larger
    is_capital = muni_code == "001"
    base_census = (
        random.randint(30000, 120000) if is_capital else random.randint(800, 15000)
    )

    participation_rate = random.uniform(0.55, 0.72)
    total_voters = int(base_census * participation_rate)

    blancos = int(total_voters * random.uniform(0.005, 0.02))
    nulos = int(total_voters * random.uniform(0.002, 0.01))
    valid_votes = total_voters - nulos
    candidate_votes = valid_votes - blancos

    # Filter parties to only those that ran in this election
    active_parties = [p for p in PARTIES if allowed_siglas is None or p["siglas"] in allowed_siglas]

    # Add more local variation
    party_votes = {}
    for party in active_parties:
        siglas = party["siglas"]
        share = shares.get(siglas, 0.0)
        if share > 0:
            noise = random.uniform(-0.06, 0.06)
            adjusted = max(0.001, share + noise)
            party_votes[siglas] = adjusted
        else:
            party_votes[siglas] = 0.0

    total_share = sum(party_votes.values())
    if total_share > 0:
        party_votes = {k: v / total_share for k, v in party_votes.items()}

    vote_counts = {}
    remaining = candidate_votes
    sorted_parties = sorted(party_votes.items(), key=lambda x: -x[1])
    for i, (siglas, share) in enumerate(sorted_parties):
        if i == len(sorted_parties) - 1:
            vote_counts[siglas] = max(0, remaining)
        else:
            v = int(candidate_votes * share)
            vote_counts[siglas] = v
            remaining -= v

    winner = max(vote_counts, key=vote_counts.get) if vote_counts else "PP"
    winner_color = next((p["color"] for p in PARTIES if p["siglas"] == winner), "#666")

    results = []
    for party in active_parties:
        siglas = party["siglas"]
        v = vote_counts.get(siglas, 0)
        pct = round(v / valid_votes * 10000) if valid_votes > 0 else 0
        results.append(
            {
                "code": party["code"],
                "siglas": siglas,
                "votes": v,
                "pct": pct,
                "color": party["color"],
            }
        )

    return {
        "province_code": prov_code,
        "municipality_code": muni_code,
        "municipality_name": muni_name,
        "census": base_census,
        "total_voters": total_voters,
        "participation_pct": round(participation_rate * 10000),
        "blancos": blancos,
        "nulos": nulos,
        "scrutiny_pct": round(scrutiny_pct * 100),
        "winner": winner,
        "winner_color": winner_color,
        "parties": sorted(results, key=lambda x: -x["votes"]),
    }


def generate_full_demo_data(scrutiny_target=85.0):
    """Generate complete demo dataset."""
    random.seed(42 + int(datetime.now().timestamp() / 60))  # Changes every minute

    timestamp = datetime.now().strftime("%y%m%d%H%M")

    # Province-level results for 2026
    provinces_2026 = {}
    for code in PROVINCES:
        prov_scrutiny = generate_scrutiny_progress(scrutiny_target)
        provinces_2026[code] = generate_province_results(
            code, BASE_SHARES_2026[code], CENSUS[code], prov_scrutiny,
            allowed_siglas=PARTIES_2026_SIGLAS
        )

    # Province-level results for 2022 (100% scrutiny)
    provinces_2022 = {}
    for code in PROVINCES:
        provinces_2022[code] = generate_province_results(
            code, BASE_SHARES_2022[code], CENSUS[code], 100.0,
            allowed_siglas=PARTIES_2022_SIGLAS
        )

    # Community totals for 2026
    community_2026 = aggregate_community(provinces_2026)
    community_2022 = aggregate_community(provinces_2022)

    # Municipality results
    municipalities = {}
    for prov_code, munis in MUNICIPALITIES.items():
        municipalities[prov_code] = []
        prov_scrutiny = provinces_2026[prov_code]["scrutiny_pct"] / 100
        for muni_code, muni_name in munis:
            muni_scrutiny = generate_scrutiny_progress(prov_scrutiny)
            mr = generate_municipality_results(
                prov_code,
                muni_code,
                muni_name,
                BASE_SHARES_2026[prov_code],
                muni_scrutiny,
                allowed_siglas=PARTIES_2026_SIGLAS,
            )
            municipalities[prov_code].append(mr)

    # Last seat analysis
    last_seat = compute_last_seat(provinces_2026)

    return {
        "timestamp": timestamp,
        "envio": random.randint(15, 45),
        "phase": "escrutinio",
        "community_2026": community_2026,
        "community_2022": community_2022,
        "provinces_2026": provinces_2026,
        "provinces_2022": provinces_2022,
        "municipalities": municipalities,
        "last_seat": last_seat,
        "parties": PARTIES,
    }


def aggregate_community(provinces):
    """Aggregate province data into community totals."""
    total_census = sum(p["census"] for p in provinces.values())
    total_voters = sum(p["total_voters"] for p in provinces.values())
    total_censo_escrutado = sum(p["censo_escrutado"] for p in provinces.values())
    total_blancos = sum(p["blancos"] for p in provinces.values())
    total_nulos = sum(p["nulos"] for p in provinces.values())
    total_abstention = sum(p["abstention"] for p in provinces.values())

    # Aggregate party votes and seats
    party_totals = {}
    for prov in provinces.values():
        for party in prov["parties"]:
            key = party["siglas"]
            if key not in party_totals:
                party_totals[key] = {
                    "votes": 0,
                    "seats": 0,
                    "color": party["color"],
                    "code": party["code"],
                }
            party_totals[key]["votes"] += party["votes"]
            party_totals[key]["seats"] += party.get("seats", 0)

    valid_votes = total_voters - total_nulos

    parties = []
    for siglas, data in party_totals.items():
        pct = round(data["votes"] / valid_votes * 10000) if valid_votes > 0 else 0
        parties.append(
            {
                "code": data["code"],
                "siglas": siglas,
                "votes": data["votes"],
                "pct": pct,
                "seats": data["seats"],
                "color": data["color"],
            }
        )

    scrutiny_pct = (
        round(total_censo_escrutado / total_census * 10000) if total_census > 0 else 0
    )

    return {
        "census": total_census,
        "censo_escrutado": total_censo_escrutado,
        "scrutiny_pct": scrutiny_pct,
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
        "total_seats": TOTAL_SEATS,
        "parties": sorted(parties, key=lambda x: -x["votes"]),
    }


def compute_last_seat(provinces):
    """Compute last seat analysis per province."""
    analysis = []
    for prov_code, prov in provinces.items():
        seats = SEATS_PER_PROVINCE.get(prov_code, 0)
        if seats == 0:
            continue

        votes = {p["siglas"]: p["votes"] for p in prov["parties"]}
        total_v = sum(votes.values())
        eligible = {
            k: v for k, v in votes.items() if total_v > 0 and v / total_v >= 0.03
        }

        if not eligible:
            continue

        # Get current allocation
        current = dhondt(votes, seats)

        # Find who got the last seat
        # Remove one seat and see who loses it
        if seats > 1:
            reduced = dhondt(votes, seats - 1)
            for party, s in current.items():
                if s > reduced.get(party, 0):
                    last_winner = party
                    break
            else:
                last_winner = max(current, key=current.get)

            # Find closest competitor for that seat
            last_winner_quotient = (
                votes.get(last_winner, 0) / current[last_winner]
                if current.get(last_winner, 0) > 0
                else 0
            )

            closest = None
            min_diff = float("inf")
            for party, v in eligible.items():
                if party == last_winner:
                    continue
                quotient = v / (current.get(party, 0) + 1)
                diff = last_winner_quotient - quotient
                if 0 < diff < min_diff:
                    min_diff = diff
                    closest = party

            # Estimate votes needed
            votes_needed = (
                int(min_diff * (current.get(closest, 0) + 1)) + 1
                if closest and min_diff != float("inf")
                else 0
            )

            winner_color = next(
                (p["color"] for p in PARTIES if p["siglas"] == last_winner), "#666"
            )
            closest_color = (
                next((p["color"] for p in PARTIES if p["siglas"] == closest), "#666")
                if closest
                else "#666"
            )

            analysis.append(
                {
                    "province_code": prov_code,
                    "province_name": PROVINCES[prov_code],
                    "seats": seats,
                    "last_seat_winner": last_winner,
                    "last_seat_winner_color": winner_color,
                    "closest_competitor": closest or "—",
                    "closest_competitor_color": closest_color,
                    "votes_difference": votes_needed,
                }
            )

    return analysis


def generate_participation_data():
    """Generate participation advance data."""
    phases = []
    for phase_num in range(1, 4):
        hour = 12 + (phase_num - 1) * 3  # 12:00, 15:00, 18:00
        provinces = {}
        for code in PROVINCES:
            base_rate = 0.15 * phase_num + random.uniform(-0.03, 0.03)
            provinces[code] = {
                "province_code": code,
                "province_name": PROVINCES[code],
                "census": CENSUS[code],
                "participation_count": int(CENSUS[code] * base_rate),
                "participation_pct": round(base_rate * 10000),
                "mesas_reported": random.randint(
                    int(CENSUS[code] / 800 * 0.8), int(CENSUS[code] / 800)
                ),
            }
        total_census = sum(CENSUS.values())
        total_participation = sum(p["participation_count"] for p in provinces.values())
        phases.append(
            {
                "phase": phase_num,
                "hour": f"{hour}:00",
                "community_pct": round(total_participation / total_census * 10000),
                "provinces": provinces,
            }
        )
    return phases
