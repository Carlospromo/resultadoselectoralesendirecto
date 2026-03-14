"""Configuration for the electoral dashboard."""

import os

# Base URL for the electoral data server
ELECTORAL_BASE_URL = os.getenv("ELECTORAL_BASE_URL", "https://ccyl2026elecciones-prensa.es")

# API authentication credentials (set via environment variables in production)
ELECTORAL_API_USER = os.getenv("ELECTORAL_API_USER", "cyluser124")
ELECTORAL_API_PASSWORD = os.getenv("ELECTORAL_API_PASSWORD", "aeve6ezi")

# Election code for Castilla y León 2026
ELECTION_CODE = "508"

# Previous election reference
PREV_ELECTION_REF = "02-22"

# Province codes for Castilla y León
PROVINCES = {
    "05": "Ávila",
    "09": "Burgos",
    "24": "León",
    "34": "Palencia",
    "37": "Salamanca",
    "40": "Segovia",
    "42": "Soria",
    "47": "Valladolid",
    "49": "Zamora",
}

# Seats per province (81 total from circumscriptions + 1 = 81, actually 81 seats)
# CyL has 81 seats distributed by province
SEATS_PER_PROVINCE = {
    "05": 3,  # Ávila
    "09": 16,  # Burgos
    "24": 15,  # León
    "34": 5,  # Palencia
    "37": 12,  # Salamanca
    "40": 5,  # Segovia
    "42": 3,  # Soria
    "47": 16,  # Valladolid
    "49": 7,  # Zamora
}
# Total: 82 seats (corrected)
TOTAL_SEATS = 82

# Auto-refresh interval (seconds)
REFRESH_INTERVAL = int(os.getenv("REFRESH_INTERVAL", "30"))

# Demo mode
DEMO_MODE = os.getenv("DEMO_MODE", "true").lower() == "true"

# Server settings
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8000"))
